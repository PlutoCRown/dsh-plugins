// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chunkCal, estimateSpeechSeconds, isLatinHeavy, spanParts, splitText } from './chunking.js';
import { CLOUD_TTS_DEFAULTS, cloudTier, cloudWithRetry, getCloudUsageSummary, loadHostCloudSettings, recordCloudUsage, saveHostCloudSettings, splitCloudPackets, synthesizeCloud, synthesizeCloudPacket } from './cloud.js';
import { COSY_DEFAULTS, cosyConfig, cosyStartupHint, synthesizeCosy } from './cosy.js';
import { HOST_BUILD, PLUGIN_META, RECENT_CAP, WORKER_META, recentErrors, recordHostError } from './diagnose.js';
import { synthesize } from './edge.js';
import { GSV_DEFAULTS, gsvConfig, loadHostGsvSettings, pickGsvSplitMethod, resolveGsvBaseUrl, saveHostGsvSettings, synthesizeGsv } from './gsv.js';
import { hostErr, writeErr, writeJson, writeRouteError } from './http.js';
import { INDEX_TTS2_DEFAULTS, indexStartupHint, indexTts2Config, synthesizeIndexTts2 } from './index-tts.js';
import { ingestSessionEvent, notifyState } from './notify.js';
import { fetchManifest, finishPackProgress, installPack, installedPacks, packProgress, packsDir, saveInstalledPacks, setPackProgress } from './packs.js';
import { getProvider } from './providers.js';
import { RVC_DEFAULTS, hashText, rvcConfig, rvcFingerprint, rvcJson, rvcStartupHint, synthesizeRvc } from './rvc.js';
import { getCalibration, loadHostCosySettings, loadHostIndexSettings, loadHostRvcSettings, saveHostCosySettings, saveHostIndexSettings, saveHostRvcSettings } from './store.js';

export function apply(ctx) {
  const webServer = ctx.get('webServer');
  if (!webServer) return;

  // Approval voice alerts: subscribe to the session/event firehose (the
  // sandbox exposes ctx.on; feature-detect so the smoke fake-ctx still works).
  if (typeof ctx.on === 'function') {
    ctx.effect(
      () =>
        ctx.on('session/event', (_session, event) => {
          try {
            ingestSessionEvent(event);
          } catch (e) { /* observer failures are logged-and-contained by design */ }
        }),
      'dsh-plugin-tts: session events (approval alerts)',
    );
  }

  const files = new Map();   // id -> absolute mp3 path
  const cache = new Map();   // voice|text -> url
  let seq = 0;

  // --- adaptive chunk job registry (rvc long reads) ---
  // Indexed serve model: each part has a fixed index. Synthesis fills
  // job.urls[idx] (url string, false = skipped after retry, undefined =
  // pending) strictly through the serial job.tail chain; serving always
  // advances job.serveIdx in order and awaits that index's own synthesis.
  // This closes the fastFirst race where a background-prewarmed chunk and an
  // on-demand /rvc-next request shared one nextIdx cursor: the on-demand
  // request could synthesize parts[2] while parts[1] was still warming, and
  // the client (which fills queue[want] in request order) would play 1,3,2.
  const jobs = new Map();    // jobId -> { id, voice, custom, parts, serveIdx, synthIdx, urls, pendings, tail, done, finishedAt, created }
  let jobSeq = 0;

  // Per-chunk retry budget: a transient blip (network/5xx/GPU hiccup) retries
  // the SAME chunk once after a short backoff; a hard failure (400/401/403,
  // missing key/model) fails fast without burning the retry. Exhausted chunks
  // are SKIPPED (not fatal): playback continues with the next chunk and the
  // client toasts which segment was skipped. serveIdx only advances when its
  // own index resolves — order is never broken.
  function isHardChunkError(e) {
    const msg = String((e && e.message) || e);
    return /HTTP 40[013]|host\.(cloud(NoKey|KeyInvalid|BadRequest)|noModelConfigured|piperUnconfigured)/.test(msg);
  }

  function storeChunkFile(job, idx, audioPath) {
    const id = 'c' + (++seq).toString(36) + '-' + hashText(job.parts[idx]).slice(0, 6);
    files.set(id, audioPath);
    if (files.size > 300) {
      const first = files.keys().next().value;
      if (first !== undefined) files.delete(first);
    }
    return '/dsh-tts-audio/' + id;
  }

  // Synthesize parts[idx], store the result in job.urls[idx], resolve with the
  // serve payload for that index. Serialized on job.tail; concurrent callers
  // awaiting the same idx share the one synthesis via job.pendings.
  function synthChunkAt(job, idx) {
    const existing = job.pendings.get(idx);
    if (existing) return existing;
    const run = async () => {
      if (job.done) return { done: true };
      const text = job.parts[idx];
      let audioPath = null;
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          audioPath = await job.sink(text);
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if (isHardChunkError(e)) break;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
        }
      }
      if (lastErr) {
        // Skip, don't kill the job: record the hole at its own index so the
        // serve cursor still walks it in order; the client surfaces { skipped }
        // as a toast.
        job.urls[idx] = false;
        const skipErr = String((lastErr && lastErr.message) || lastErr);
        try { (job.skipErrors || (job.skipErrors = {} as Record<string, any>))[idx] = skipErr.slice(0, 300); } catch (e) { /* best-effort */ }
        recordHostError({
          provider: job.provider || '?',
          voice: job.voice,
          textLen: String(job.parts[idx] || '').length,
          stage: 'chunk ' + (idx + 1) + '/' + job.parts.length,
          error: skipErr.slice(0, 300)
        });
        return { skipped: idx + 1, error: skipErr };
      }
      const url = storeChunkFile(job, idx, audioPath);
      job.urls[idx] = url;
      return { url };
    };
    const p = job.tail.then(run, run);
    job.tail = p.catch(() => {}); // keep the chain alive even on per-chunk failure
    job.pendings.set(idx, p);
    const forget = () => { if (job.pendings.get(idx) === p) job.pendings.delete(idx); };
    p.then(forget, forget);
    return p;
  }

  // One summary line per finished chunked job (drained or cancelled): without
  // it a serve-order incident leaves zero host trace (the 1/3/2 swap recorded
  // nothing). Idempotent — re-polls after completion must not duplicate it.
  // No message text, only counts (same privacy rule as the error ring).
  function noteJobDone(job, outcome) {
    if (!job || job.doneLogged) return;
    job.doneLogged = true;
    try {
      const skipped = Object.keys(job.skipErrors || {}).map((k) => Number(k) + 1).sort((a, b) => a - b);
      recordHostError({
        provider: job.provider || '?',
        voice: job.voice,
        total: job.parts.length,
        served: job.serveIdx,
        skipped,
        stage: 'job',
        kind: 'info',
        ms: Date.now() - (job.created || Date.now()),
        error: 'outcome=' + outcome + ' served=' + job.serveIdx + '/' + job.parts.length +
          ' skipped=[' + skipped.join(',') + ']'
      });
    } catch (e) { /* logging must never break serving */ }
  }

  // Serve the next index in order, awaiting its own synthesis when needed.
  // Never synthesizes serveIdx+1 before serveIdx resolves, so the client —
  // which fills queue[want] in request order — always gets parts in order.
  async function nextJobChunk(jobId) {
    const job = jobs.get(jobId);
    if (!job) return { done: true, gone: true };
    if (job.done) return { done: true };
    const idx = job.serveIdx;
    if (idx >= job.parts.length) {
      job.finishedAt = job.finishedAt || Date.now();
      noteJobDone(job, 'drained');
      return { done: true };
    }
    const known = job.urls[idx];
    if (typeof known === 'string' || known === false) {
      job.serveIdx++;
      const more = job.serveIdx < job.parts.length;
      if (!more) {
        job.finishedAt = job.finishedAt || Date.now();
        noteJobDone(job, 'drained');
      }
      if (known === false) {
        return { skipped: idx + 1, error: job.skipErrors ? job.skipErrors[idx] || '' : '', more, index: idx };
      }
      return { url: known, more, index: idx };
    }
    const r = await synthChunkAt(job, idx);
    if (!jobs.get(jobId) || job.done) return { done: true };
    // synthChunkAt stored urls[idx]; serve it now (skip entries included).
    if (job.serveIdx !== idx) {
      // A cancel/retry moved the cursor while we awaited; re-enter once.
      return nextJobChunk(jobId);
    }
    job.serveIdx++;
    const more = job.serveIdx < job.parts.length;
    if (!more) {
      job.finishedAt = job.finishedAt || Date.now();
      noteJobDone(job, 'drained');
    }
    if (r && r.url) return { url: r.url, more, index: idx };
    if (r && r.skipped) return { skipped: idx + 1, error: r.error || '', more, index: idx };
    return { done: true };
  }

  // Explicit cancel: the client abandons a chunked job early (user stops /
  // switches message). Stop scheduling further chunks and drop the job from the
  // registry immediately instead of waiting for the lazy 2/10-min GC, so the
  // local RVC GPU/memory is released promptly. The in-flight chunk (if any)
  // finishes writing a harmless temp file; no new chunks are started.
  function cancelJob(jobId) {
    const job = jobs.get(jobId);
    if (!job) return false;
    job.done = true;
    job.finishedAt = job.finishedAt || Date.now();
    noteJobDone(job, 'cancelled');
    jobs.delete(jobId);
    return true;
  }

  function cleanupJobs() {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (job.finishedAt && now - job.finishedAt > 120000) jobs.delete(id);
      else if (!job.finishedAt && now - job.created > 600000) jobs.delete(id);
    }
    if (jobs.size > 50) {
      const entries = [...jobs.entries()].sort((x, y) => {
        const a = x[1].finishedAt || Number.MAX_SAFE_INTEGER;
        const b = y[1].finishedAt || Number.MAX_SAFE_INTEGER;
        return a - b;
      });
      while (jobs.size > 50) jobs.delete(entries.shift()[0]);
    }
  }

  const speakDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/speak',
    async handler(req, res) {
      const t0 = Date.now();
      let dbg = null; // { provider, voice, textLen } for the error log below
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const text = String((parsed && parsed.text) || '').trim();
        if (!text) {
          writeJson(res, 400, { error: 'empty text' });
          return;
        }
        const voice = String((parsed && parsed.voice) || 'zh-CN-XiaoxuanNeural');
        const provider = String((parsed && parsed.provider) || 'edge-tts');
        const custom = (parsed && parsed.custom) || null;
        const prosody = (parsed && parsed.prosody) || null;
        dbg = { provider, voice, textLen: text.length };
        const cfg = provider === 'rvc' ? rvcConfig(custom) : null;
        const indexCfg = provider === 'index-tts2' ? indexTts2Config(custom, voice) : null;
        const cosyCfg = provider === 'cosyvoice' ? cosyConfig(custom, voice) : null;
        const gsvCfg = provider === 'gpt-sovits' ? gsvConfig(custom) : null;
        // The cache key must reflect the endpoint actually used, including the
        // Host-file fallback: otherwise switching the saved baseUrl would serve
        // audio synthesized by the previous endpoint for the same text.
        if (gsvCfg) gsvCfg.baseUrl = resolveGsvBaseUrl(custom);
        {
          // Model/reference identity for triage (basenames only — never full
          // paths, never key material).
          const base = (p) => String(p || '').split(/[\\/]/).pop().slice(0, 80);
          if (provider === 'rvc' && cfg) {
            if (cfg.model) dbg.model = base(cfg.model);
            if (cfg.index) dbg.index = base(cfg.index);
          } else if ((provider === 'index-tts2' || provider === 'cosyvoice') && custom && custom.voice) {
            dbg.ref = base(custom.voice);
          } else if (provider === 'local-piper' && custom && custom.piperModel) {
            dbg.model = base(custom.piperModel);
          }
        }
        const cloudVoice = provider === 'google-cloud-tts'
          ? (String((custom && custom.voice) || voice || CLOUD_TTS_DEFAULTS.voice).trim() || CLOUD_TTS_DEFAULTS.voice)
          : null;
        const providerKey = provider === 'rvc'
          ? 'rvc|' + rvcFingerprint(cfg)
          : provider === 'index-tts2'
            ? 'index-tts2|' + JSON.stringify(indexCfg || {})
            : provider === 'cosyvoice'
              ? 'cosyvoice|' + JSON.stringify(cosyCfg || {})
              : provider === 'gpt-sovits'
                ? 'gpt-sovits|' + JSON.stringify(gsvCfg || {})
              : provider === 'google-cloud-tts'
              ? 'google-cloud-tts|' + (cloudVoice || '') + '|' + JSON.stringify(prosody || {})
              : provider + '|' + JSON.stringify(prosody || {});
        const key = providerKey + '|' + voice + '|' + text;
        const hit = cache.get(key);
        if (hit) {
          // Harden: the cached URL may point to a file already evicted from the
          // `files` map or cleaned from the OS temp dir. Only reuse it if the
          // backing file still exists; otherwise re-synthesize (avoids a stale
          // URL that would 404 at play time).
          const hitId = String(hit).split('/').pop();
          const hitPath = files.get(hitId);
          if (hitPath && existsSync(hitPath)) {
            writeJson(res, 200, { url: hit, cached: true });
            return;
          }
          cache.delete(key);
        }

        // ---- adaptive chunked progressive playback ----
        // Long reads stream progressively ("first chunk plays while the rest
        // synthesize") for RVC / Index-TTS2 / CosyVoice / Cloud / plain Edge
        // TTS, reusing one pipeline: RVC uses the calibration-probed chunk
        // size; Index-TTS2, CosyVoice and Edge use a fixed size (remote/local
        // synthesis is the bottleneck, no local speed to probe). Cloud uses
        // splitCloudPackets (sentence split + atomic protection from splitText,
        // then byte packing under the 5000-byte sync hard limit); short Cloud
        // text stays in the single-URL branch below as long as it fits one packet.
        const chunkable = estimateSpeechSeconds(text) > 12;
        if (chunkable) {
          cleanupJobs();
          const cal = provider === 'rvc'
            ? await getCalibration(cfg)
            : chunkCal(provider);
          if (provider === 'rvc') {
            // Calibration outcome explains chunked-playback starvation
            // (wrong chunkSec/prewarm, stale disk entry, failed probe).
            recordHostError({
              provider, voice, textLen: text.length,
              stage: 'calibration', kind: 'info',
              error: 'ratio=' + (cal.ratio === null || cal.ratio === undefined ? '?' : Number(cal.ratio).toFixed(2)) +
                ' chunkSec=' + cal.chunkSec + ' prewarm=' + cal.prewarm +
                ' probeFailed=' + (!!cal.probeFailed) + ' fromDisk=' + (!!cal.fromDisk)
            });
          }
          // fastFirst (edge/cloud only): TTFB = 1 block. Synthesize chunk 0,
          // return immediately, warm the rest in the background through the
          // same serial tail chain. Serving is strictly by index (serveIdx),
          // so a still-warming chunk is awaited — never overtaken by a later
          // one. Local synthesis (rvc/index/cosy, ratio 0.5-1.1) keeps full
          // prewarm (no fastFirst) so playback never starves.
          const maxChars = Math.max(16, Math.round(cal.chunkSec * (isLatinHeavy(text) ? 12 : 3.6)));
          const parts = provider === 'google-cloud-tts'
            ? splitCloudPackets(text)
            : splitText(text, maxChars);
          // Block spans for scroll-follow highlight mapping (P1-3); omitted
          // when unwalkable — the client falls back to equal division.
          const spans = spanParts(text, parts);
          if (parts.length > 1) {
            const jobId = 'j' + (++jobSeq).toString(36);
            const job = {
              id: jobId,
              provider,
              voice,
              custom,
              sink: provider === 'rvc'
                ? t => synthesizeRvc(t, voice, custom)
                : provider === 'index-tts2'
                  ? t => synthesizeIndexTts2(t, voice, custom)
                  : provider === 'cosyvoice'
                    ? t => synthesizeCosy(t, voice, custom)
                    : provider === 'gpt-sovits'
                      ? t => synthesizeGsv(t, voice, prosody, custom)
                    : provider === 'google-cloud-tts'
                    ? t => synthesizeCloud(t, cloudVoice || voice, prosody, custom)
                    : t => synthesize(t, voice, prosody || undefined),
              parts,
              serveIdx: 0,
              synthIdx: 0,
              urls: new Array(parts.length),
              skipErrors: {},
              pendings: new Map(),
              tail: Promise.resolve(),
              done: false,
              finishedAt: null,
              created: Date.now()
            };
            jobs.set(jobId, job);
            const prewarm = Math.min(cal.prewarm, parts.length);
            if (cal.fastFirst) {
              // First chunk awaited (failure -> 500 like before, never a
              // half-baked job); the rest warm in the background, each bound
              // to its own index. A background failure is recorded at its
              // index and served as { skipped } in order — never overtaken.
              const first = await synthChunkAt(job, 0);
              job.synthIdx = 1;
              if (!first || !first.url) {
                jobs.delete(jobId);
                throw hostErr('首段合成失败', 'host.chunkFail');
              }
              job.serveIdx = 1;
              for (let i = 1; i < prewarm; i++) {
                job.synthIdx = i + 1;
                synthChunkAt(job, i).catch(() => { /* served as skip in order */ });
              }
              writeJson(res, 200, {
                jobId,
                chunks: [first.url],
                total: parts.length,
                ratio: cal.ratio,
                chunkSec: cal.chunkSec,
                ...(spans ? { spans } : {})
              });
              return;
            }
            const urls = [];
            let playable = 0;
            const prewarmSkipped = [];
            for (let i = 0; i < prewarm; i++) {
              job.synthIdx = i + 1;
              const r = await synthChunkAt(job, i);
              // Keep index alignment (a skipped prewarm chunk stays a `false`
              // hole the client walks over in order) instead of compacting.
              // Skipped prewarm chunks are SILENT otherwise (the skip happened
              // during /speak, not at /rvc-next time), so report their 1-based
              // numbers explicitly for the client toast.
              if (r && r.url) { urls.push(r.url); playable++; }
              else { urls.push(false); prewarmSkipped.push(i + 1); }
            }
            job.serveIdx = prewarm;
            if (!playable) {
              // all prewarm chunks skipped/failed (e.g. service down): never
              // hand out a half-baked job with zero playable audio.
              jobs.delete(jobId);
              throw hostErr('首段合成失败', 'host.chunkFail');
            }
            writeJson(res, 200, {
              jobId,
              chunks: urls,
              total: parts.length,
              ratio: cal.ratio,
              chunkSec: cal.chunkSec,
              skipped: prewarmSkipped,
              ...(spans ? { spans } : {})
            });
            return;
          }
        }

        const absPath = await getProvider(provider).synthesizeShort(
          text, voice, prosody, custom,
        );
        const id = 'a' + (++seq).toString(36) + '-' + hashText(text).slice(0, 6);
        files.set(id, absPath);
        if (files.size > 300) {
          const first = files.keys().next().value;
          if (first !== undefined) files.delete(first);
        }
        const url = '/dsh-tts-audio/' + id;
        cache.set(key, url);
        if (cache.size > 60) {
          const first = cache.keys().next().value;
          if (first !== undefined) cache.delete(first);
        }
        writeJson(res, 200, { url });
      } catch (e) {
        if (dbg) {
          recordHostError(Object.assign({}, dbg, {
            stage: 'speak',
            ms: Date.now() - t0,
            error: String((e && e.message) || e).slice(0, 300)
          }));
        }
        writeRouteError(res, e);
      }
    }
  });

  const audioDisposer = webServer.register({
    kind: 'prefix',
    path: '/dsh-tts-audio',
    async handler(req, res) {
      try {
        const url = req.url || '/';
        const segs = url.split('?')[0].split('/').filter(Boolean);
        const id = segs[segs.length - 1] || '';
        const download = new URL(url, 'http://x').searchParams.get('download') === '1';
        const absPath = files.get(id);
        if (!absPath || !existsSync(absPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('not found');
          return;
        }
        const bytes = readFileSync(absPath);
        // Container comes from the file extension we wrote (GPT-SoVITS
        // may return ogg/aac too, not just wav).
        const ext = String(absPath).toLowerCase().split('.').pop();
        const MIME = {
          wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac',
          ogg: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac',
          aiff: 'audio/aiff', pcm: 'audio/L16'
        };
        const mime = MIME[ext] || 'audio/mpeg';
        const headers = {
          'Content-Type': mime,
          'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff'
        };
        if (download) {
          // send as a downloadable attachment so users can keep the synthesized
          // audio (Edge base, RVC-converted, Index-TTS2 or GPT-SoVITS)
          const filename = 'dsh-tts-' + id + '.' + (MIME[ext] ? ext : 'mp3');
          headers['Content-Disposition'] = "attachment; filename=\"" + filename + "\"";
        }
        res.writeHead(200, headers);
        res.end(bytes);
      } catch (e) {
        try {
          if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('tts audio error');
        } catch (e2) { /* socket gone */ }
      }
    }
  });

  const filesDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-files',
    async handler(req, res) {
      const q = new URL(req.url || '', 'http://x').searchParams;
      const baseUrl = String(q.get('baseUrl') || RVC_DEFAULTS.baseUrl).replace(/\/+$/, '');
      try {
        const kind = q.get('kind') === 'index' ? 'index' : 'pth';
        const r = await fetch(baseUrl + '/files?kind=' + kind, {
          signal: AbortSignal.timeout(15000)
        });
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          writeErr(res, 502, `RVC /files 接口异常（HTTP ${r.status}）：${(data && data.message) || r.statusText}`, { code: "host.filesHttpFail", params: { status: r.status } });
          return;
        }
        writeJson(res, 200, data || { ok: false, files: [] });
      } catch (e) {
        const startup = rvcStartupHint();
        const rawError = String((e && e.message) || e);
        writeErr(res, 502,
          `无法连接本地 RVC 服务（${baseUrl}）——浏览本地文件需要它先运行。\n` +
          startup +
          `\n并确认设置里的「服务地址」与端口一致。原始错误：${rawError}`,
          { code: "host.filesNeedsServer", params: { baseUrl, startup, error: rawError } }
        );
      }
    }
  });

  const nextDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-next',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const jobId = q.get('job') || '';
        const cancel = q.get('cancel') === '1';
        cleanupJobs();
        if (cancel) {
          // client abandon: release the job now (see cancelJob)
          const was = cancelJob(jobId);
          writeJson(res, 200, { done: true, cancelled: was });
          return;
        }
        const r = await nextJobChunk(jobId);
        writeJson(res, 200, r);
      } catch (e) {
        writeErr(res, 500, `后续段落合成失败：${String((e && e.message) || e)}`, { code: "host.chunkFail" });
      }
    }
  });

  const compactDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-compact-index',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const baseUrl = String(parsed.baseUrl || RVC_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const data = await rvcJson(baseUrl, '/compact-index', {
          index: String(parsed.index || ''),
          target_vectors: Number(parsed.target_vectors || 10000),
          out_dir: String(parsed.out_dir || '')
        }, 300000);
        writeJson(res, 200, data);
      } catch (e) {
        const msg = String((e && e.message) || e);
        const needsServer = /无法连接本地 RVC 推理服务/.test(msg);
        const startup = rvcStartupHint();
        writeErr(res, 502,
          needsServer
            ? `无法连接本地 RVC 服务——生成紧凑索引需要它先运行。\n` +
              startup +
              `\n原始错误：${msg}`
            : `紧凑索引生成失败：${msg}`,
          {
            code: needsServer ? "host.compactNeedsServer" : "host.compactFail",
            params: needsServer ? { baseUrl, startup, error: msg } : { error: msg }
          }
        );
      }
    }
  });

  const packsDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-packs',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const registry = q.get('registry') || '';
        const proxy = q.get('proxy') || '';
        const { data } = await fetchManifest(registry, proxy);
        writeJson(res, 200, data);
      } catch (e) {
        writeErr(res, 502, `获取音色包列表失败：${String((e && e.message) || e)}`, { code: "host.packsListFail" });
      }
    }
  });

  const packsInstalledDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-packs-installed',
    async handler(req, res) {
      try {
        writeJson(res, 200, { installed: installedPacks(), packsDir: packsDir() });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  const packInstallDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-pack-install',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const registry = String(parsed.registry || '');
        const packId = String(parsed.packId || '').trim();
        const indexId = parsed.indexId ? String(parsed.indexId) : '';
        const progressKey = parsed.progressKey ? String(parsed.progressKey).slice(0, 80) : '';
        const proxy = parsed.proxy ? String(parsed.proxy).slice(0, 300) : '';
        if (!registry || !packId) {
          writeErr(res, 400, 'registry 与 packId 必填', { code: 'host.registryPackRequired' });
          return;
        }
        // create the progress entry BEFORE the manifest fetch so the client's
        // poll never sees an empty gap and mistakes it for "finished"
        setPackProgress(progressKey, { phase: '准备', phaseKey: 'prepare', done: 0, total: 0 });
        try {
          const result = await installPack(registry, packId, indexId, progressKey, proxy);
          writeJson(res, 200, result);
        } catch (e) {
          finishPackProgress(progressKey);
          writeErr(res, 502, `音色包安装失败：${String((e && e.message) || e)}`, { code: "host.packInstallFail" });
        }
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  const packUninstallDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-pack-uninstall',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const packId = String(parsed.packId || '').trim();
        if (!packId) {
          writeErr(res, 400, 'packId 必填', { code: 'host.packIdRequired' });
          return;
        }
        const stem = packId.replace(/[^\w.-]/g, '_');
        const dir = path.join(packsDir(), stem);
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch (e) { /* best-effort */ }
        const installed = installedPacks();
        delete installed[packId];
        saveInstalledPacks(installed);
        writeJson(res, 200, { ok: true });
      } catch (e) {
        writeErr(res, 502, `卸载失败：${String((e && e.message) || e)}`, { code: "host.packUninstallFail" });
      }
    }
  });

  const diagnoseDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/diagnose',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const baseUrl = String(parsed.rvcBaseUrl || RVC_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const checks = [];

        // 1) Edge TTS online synthesis
        const edgeCheck = { id: 'edge', name: 'Edge TTS 在线合成', ok: false, cls: '', detail: '' };
        try {
          const t0 = Date.now();
          await synthesize('测试一下。', 'zh-CN-XiaoxuanNeural', {});
          edgeCheck.ok = true;
          edgeCheck.cls = 'ok';
          edgeCheck.detail = '正常（' + (Date.now() - t0) + 'ms）';
        } catch (e) {
          const msg = String((e && e.message) || e);
          if (msg.includes('1007')) {
            edgeCheck.cls = 'voice';
            edgeCheck.detail = '音色被端点移除（1007）：请换用列表内的音色';
          } else if (/403|Sec-MS-GEC|1006|timeout|websocket|closed early/i.test(msg)) {
            edgeCheck.cls = 'protocol';
            edgeCheck.detail = 'Edge 端点协议/网络异常：' + msg.slice(0, 140);
          } else {
            edgeCheck.cls = 'connect';
            edgeCheck.detail = '网络/连接异常：' + msg.slice(0, 140);
          }
        }
        checks.push(edgeCheck);

        // 2) RVC server reachability + loaded model status
        const rvcCheck = { id: 'rvc-server', name: '本地 RVC 服务', ok: false, cls: '', detail: '' };
        const modelCheck = { id: 'rvc-model', name: 'RVC 模型', ok: false, cls: '', detail: '' };
        try {
          const r = await fetch(baseUrl + '/health', { signal: AbortSignal.timeout(6000) });
          const d = await r.json().catch(() => null);
          if (!r.ok || !d || d.ok !== true) {
            rvcCheck.cls = 'protocol';
            rvcCheck.detail = '服务响应异常（HTTP ' + r.status + '）';
          } else {
            rvcCheck.ok = true;
            rvcCheck.cls = 'ok';
            rvcCheck.detail = '在线' + (d.gpu_name ? ' · ' + d.gpu_name + ' · ' + (d.vram_gb || '?') + 'GB' : '');
            if (d.model_loaded) {
              modelCheck.ok = true;
              modelCheck.cls = 'ok';
              modelCheck.detail = '已加载：' + (d.model || '');
            } else {
              modelCheck.cls = 'warn';
              modelCheck.detail = '服务在线但未加载模型——填好模型路径后，首次朗读会自动加载';
            }
          }
        } catch (e) {
          rvcCheck.cls = 'connect';
          rvcCheck.detail = '无法连接（' + baseUrl + '）——请先启动 rvc-server.py（见使用手册 §4.2），并确认「服务地址」';
          modelCheck.cls = 'skip';
          modelCheck.detail = '服务未连上，跳过模型检查';
        }
        checks.push(rvcCheck, modelCheck);

        // 3) Local Index-TTS2 service (reference-audio voice engine)
        const indexBaseUrl = String(parsed.indexBaseUrl || INDEX_TTS2_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const indexCheck = { id: 'index-server', name: '本地 Index-TTS2 服务', ok: false, cls: '', detail: '' };
        const indexVoiceCheck = { id: 'index-voice', name: 'Index-TTS2 参考音色', ok: false, cls: '', detail: '' };
        try {
          const r = await fetch(indexBaseUrl + '/health', { signal: AbortSignal.timeout(6000) });
          const d = await r.json().catch(() => null);
          if (!r.ok || !d) {
            indexCheck.cls = 'protocol';
            indexCheck.detail = '服务响应异常（HTTP ' + r.status + '）';
          } else {
            indexCheck.ok = true;
            indexCheck.cls = 'ok';
            indexCheck.detail = '在线' + (d.model_loaded === false ? '（模型未加载）' : '');
            try {
              const vr = await fetch(indexBaseUrl + '/api/v1/voices', { signal: AbortSignal.timeout(6000) });
              const vd = await vr.json().catch(() => null);
              const voices = (vd && Array.isArray(vd.voices)) ? vd.voices : [];
              if (!vr.ok) {
                indexVoiceCheck.cls = 'protocol';
                indexVoiceCheck.detail = '音色列表异常（HTTP ' + vr.status + '）';
              } else if (!voices.length) {
                indexVoiceCheck.cls = 'warn';
                indexVoiceCheck.detail = '服务在线但 api/ckyp 为空——请放参考音频再刷新';
              } else {
                indexVoiceCheck.ok = true;
                indexVoiceCheck.cls = 'ok';
                indexVoiceCheck.detail = voices.length + ' 个参考音色：' + voices.slice(0, 3).join('、') + (voices.length > 3 ? '…' : '');
              }
            } catch (e2) {
              indexVoiceCheck.cls = 'connect';
              indexVoiceCheck.detail = '音色列表读取失败：' + String((e2 && e2.message) || e2).slice(0, 120);
            }
          }
        } catch (e) {
          indexCheck.cls = 'connect';
          indexCheck.detail = '无法连接（' + indexBaseUrl + '）——请先双击本地包里的「启动api服务.bat」，并确认「服务地址」';
          indexVoiceCheck.cls = 'skip';
          indexVoiceCheck.detail = '服务未连上，跳过音色检查';
        }
        checks.push(indexCheck, indexVoiceCheck);

        // 4) Local CosyVoice service (zero-shot prompt voice engine)
        const cosyBaseUrl = String(parsed.cosyBaseUrl || COSY_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const cosyCheck = { id: 'cosy-server', name: '本地 CosyVoice 服务', ok: false, cls: '', detail: '' };
        const cosyVoiceCheck = { id: 'cosy-voice', name: 'CosyVoice 提示音频', ok: false, cls: '', detail: '' };
        try {
          const r = await fetch(cosyBaseUrl + '/health', { signal: AbortSignal.timeout(6000) });
          const d = await r.json().catch(() => null);
          if (!r.ok || !d) {
            cosyCheck.cls = 'protocol';
            cosyCheck.detail = '服务响应异常（HTTP ' + r.status + '）';
          } else {
            cosyCheck.ok = true;
            cosyCheck.cls = 'ok';
            cosyCheck.detail = '在线' + (d.gpu_name ? ' · ' + d.gpu_name + ' · ' + (d.vram_gb || '?') + 'GB' : '');
            try {
              const vr = await fetch(cosyBaseUrl + '/voices', { signal: AbortSignal.timeout(6000) });
              const vd = await vr.json().catch(() => null);
              const voices = (vd && Array.isArray(vd.voices)) ? vd.voices : [];
              if (!vr.ok) {
                cosyVoiceCheck.cls = 'protocol';
                cosyVoiceCheck.detail = '提示音频列表异常（HTTP ' + vr.status + '）';
              } else if (!voices.length) {
                cosyVoiceCheck.cls = 'warn';
                cosyVoiceCheck.detail = '服务在线但 prompts 为空——请放提示音频再刷新';
              } else {
                cosyVoiceCheck.ok = true;
                cosyVoiceCheck.cls = 'ok';
                cosyVoiceCheck.detail = voices.length + ' 个提示音频：' + voices.slice(0, 3).join('、') + (voices.length > 3 ? '…' : '');
              }
            } catch (e2) {
              cosyVoiceCheck.cls = 'connect';
              cosyVoiceCheck.detail = '提示音频列表读取失败：' + String((e2 && e2.message) || e2).slice(0, 120);
            }
          }
        } catch (e) {
          cosyCheck.cls = 'connect';
          cosyCheck.detail = '无法连接（' + cosyBaseUrl + '）——请先双击本地包里的「启动cosy服务.bat」，并确认「服务地址」';
          cosyVoiceCheck.cls = 'skip';
          cosyVoiceCheck.detail = '服务未连上，跳过提示音频检查';
        }
        checks.push(cosyCheck, cosyVoiceCheck);

        // 5) Google Cloud TTS: key presence + optional live probe.
        // Skipped by default (no key configured -> neutral state, not red);
        // when probe=true and a key exists, synthesize a short test clip.
        const cloudStored = loadHostCloudSettings();
        const cloudCheck = { id: 'cloud', name: 'Google Cloud TTS', ok: false, cls: '', detail: '' };
        if (!cloudStored.apiKey) {
          cloudCheck.cls = 'skip';
          cloudCheck.detail = '未配置 API Key（设置 → 插件 → 语音 → Cloud 配置填写后可测）';
        } else if (String(parsed.cloudProbe || '') === '1') {
          const cloudVoice = String(parsed.cloudVoice || CLOUD_TTS_DEFAULTS.voice);
          try {
            const t0 = Date.now();
            await synthesizeCloudPacket('测试一下。', cloudVoice, null, cloudStored.apiKey, 30000);
            cloudCheck.ok = true;
            cloudCheck.cls = 'ok';
            cloudCheck.detail = '正常（' + (Date.now() - t0) + 'ms · ' + cloudTier(cloudVoice) + '）';
          } catch (e) {
            const msg = String((e && e.message) || e);
            if (/Key 无效|API Key/i.test(msg)) {
              cloudCheck.cls = 'voice';
              cloudCheck.detail = 'Key 无效或未启用 Text-to-Speech API';
            } else {
              cloudCheck.cls = 'connect';
              cloudCheck.detail = '合成异常：' + msg.slice(0, 140);
            }
          }
        } else {
          cloudCheck.ok = true;
          cloudCheck.cls = 'ok';
          cloudCheck.detail = '已配置 API Key（勾选探测可实测合成）';
        }
        checks.push(cloudCheck);

        // 6) Local GPT-SoVITS service: reachability, then a real short
        // synthesis. Both are skipped unless this provider is active — an
        // unused default :9880 would otherwise read as a red failure for
        // everyone using Edge/RVC (same rule as the Cloud check above).
        const gsvRaw = {
          baseUrl: String(parsed.gsvBaseUrl || '').trim(),
          refAudio: String(parsed.gsvRefAudio || '').trim(),
          promptText: String(parsed.gsvPromptText || '').trim(),
          promptLang: String(parsed.gsvPromptLang || '').trim(),
          textLang: String(parsed.gsvTextLang || '').trim(),
          mediaType: String(parsed.gsvMediaType || '').trim(),
          speed: parsed.gsvSpeed,
          splitMethod: String(parsed.gsvSplitMethod || '').trim(),
          extraBody: String(parsed.gsvExtraBody || '')
        };
        const gsvCfg = gsvConfig(gsvRaw);
        const gsvCheck = { id: 'gsv-server', name: '本地 GPT-SoVITS 服务', ok: false, cls: '', detail: '' };
        const gsvSynthCheck = { id: 'gsv-synth', name: 'GPT-SoVITS 合成', ok: false, cls: '', detail: '' };
        if (String(parsed.gsvActive || '') !== '1') {
          gsvCheck.cls = 'skip';
          gsvCheck.detail = '未选用该提供者（切到「GPT-SoVITS」后会实测）';
          gsvSynthCheck.cls = 'skip';
          gsvSynthCheck.detail = '未选用该提供者，跳过合成';
        } else {
          // api_v2.py has no /health. Any HTTP response (even 404 on /) proves
          // the process is listening; a connection error is the real failure.
          // The human-facing detail shows only "在线" (reachable) — exposing the
          // raw status code (e.g. 404 on the root path) looked like an error to
          // users even though the service is up.
          let reachable = false;
          try {
            const r = await fetch(gsvCfg.baseUrl + '/', { signal: AbortSignal.timeout(8000) });
            reachable = true;
            gsvCheck.ok = true;
            gsvCheck.cls = 'ok';
            gsvCheck.detail = '在线';
          } catch (e) {
            gsvCheck.cls = 'connect';
            gsvCheck.detail = '无法连接（' + gsvCfg.baseUrl + '）——请启动 api_v2.py 并确认「服务地址」';
          }
          if (!reachable) {
            gsvSynthCheck.cls = 'skip';
            gsvSynthCheck.detail = '服务不可达，跳过合成';
          } else if (String(parsed.probe || '') === 'light') {
            // Lightweight status probe (settings-panel dots): connectivity only,
            // never spends GPU time on a real synthesis.
            gsvSynthCheck.cls = 'skip';
            gsvSynthCheck.detail = '轻量探测：跳过合成';
          } else {
            try {
              const t0 = Date.now();
              const p = await synthesizeGsv('你好，这是一个语音测试。', '', null, gsvRaw, 60000);
              const size = existsSync(p) ? readFileSync(p).length : 0;
              try { rmSync(p, { force: true }); } catch (e) { /* temp file only */ }
              gsvSynthCheck.ok = true;
              gsvSynthCheck.cls = 'ok';
              gsvSynthCheck.detail = '正常（' + (Date.now() - t0) + 'ms · ' + size + ' B · ' + gsvCfg.mediaType + '）';
            } catch (e) {
              const msg = String((e && e.message) || e);
              const code = (e && e.i18n && e.i18n.code) || '';
              if (code === 'host.gsvNoRefAudio') {
                gsvSynthCheck.cls = 'voice';
                gsvSynthCheck.detail = '未设置参考音频：' + msg.slice(0, 120);
              } else if (code === 'host.gsvBadExtra') {
                gsvSynthCheck.cls = 'protocol';
                gsvSynthCheck.detail = '高级参数不是合法 JSON 对象：' + msg.slice(0, 120);
              } else if (code === 'host.gsvBadRequest') {
                gsvSynthCheck.cls = 'protocol';
                gsvSynthCheck.detail = '参数被拒绝（检查参考音频路径 / 语言 / 输出格式）：' + msg.slice(0, 140);
              } else if (/abort|timeout|超时/i.test(msg)) {
                gsvSynthCheck.cls = 'warn';
                gsvSynthCheck.detail = '合成超时（60s）——GPU 冷启动慢可稍后重试';
              } else {
                gsvSynthCheck.cls = 'connect';
                gsvSynthCheck.detail = '合成失败：' + msg.slice(0, 160);
              }
            }
          }
        }
        checks.push(gsvCheck, gsvSynthCheck);
        // In-flight chunked jobs (counts only — never text) for "stuck at
        // segment x/y" triage when the user exports mid-read.
        const activeJobs = [...jobs.values()].map((j) => ({
          provider: j.provider || '?',
          total: j.parts.length,
          done: j.serveIdx,
          ready: (j.urls || []).filter((u) => typeof u === 'string').length
        }));
        writeJson(res, 200, {
          ok: checks.every((c) => c.ok),
          checks,
          plugin: PLUGIN_META,
          worker: WORKER_META,
          hostBuild: HOST_BUILD,
          activeJobs,
          recent: recentErrors.slice(-RECENT_CAP)
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  const packProgressDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-pack-progress',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const key = q.get('key') || '';
        const p = key ? packProgress.get(key) : undefined;
        if (p) {
          const elapsed = Math.max(1, (Date.now() - p.startedAt) / 1000);
          writeJson(res, 200, {
            phase: p.phase,
            phaseKey: p.phaseKey || (p.phase === '模型' ? 'model' : p.phase === '索引' ? 'index' : 'prepare'),
            done: p.done,
            total: p.total,
            speed: Math.round(p.done / elapsed),
            finished: !!p.finished
          });
          if (Date.now() - p.startedAt > 600000) packProgress.delete(key);
          return;
        }
        writeJson(res, 200, { waiting: true }); // entry not created yet — keep polling
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Host RVC service settings: GET returns persisted service config merged
  // over defaults; POST merges the given keys (empty string clears a key).
  // localStorage keeps UI prefs only; this file is the source of truth for
  // baseUrl/model/index across browsers and browser-data clears.
  const rvcConfigGetDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-config',
    async handler(req, res) {
      try {
        if ((req.method || 'GET').toUpperCase() !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed' });
          return;
        }
        const stored = loadHostRvcSettings();
        writeJson(res, 200, {
          rvc: {
            baseUrl: stored.baseUrl || RVC_DEFAULTS.baseUrl,
            model: stored.model || '',
            index: stored.index || ''
          }
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const rvcConfigPostDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/rvc-config-save',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const patch = (parsed && parsed.rvc && typeof parsed.rvc === 'object') ? parsed.rvc : parsed;
        if (patch.baseUrl !== undefined && typeof patch.baseUrl === 'string' && patch.baseUrl.trim() !== '') {
          const u = patch.baseUrl.trim();
          if (!/^https?:\/\//i.test(u)) {
            writeJson(res, 400, { error: '服务地址必须是 http(s) URL', i18n: { code: 'host.registryNotUrl', params: {} } });
            return;
          }
        }
        const next = saveHostRvcSettings(patch);
        writeJson(res, 200, {
          ok: true,
          rvc: {
            baseUrl: next.baseUrl || RVC_DEFAULTS.baseUrl,
            model: next.model || '',
            index: next.index || ''
          }
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Local Index-TTS2 service proxy: voices list, reference-audio upload and
  // service-address persistence. Synthesis itself goes through /speak with
  // provider 'index-tts2' (custom = shared.index), so chunking/cache stay unified.
  const indexVoicesDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/index-voices',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const baseUrl = String(q.get('baseUrl') || INDEX_TTS2_DEFAULTS.baseUrl).replace(/\/+$/, '');
        let r;
        try {
          r = await fetch(baseUrl + '/api/v1/voices', { signal: AbortSignal.timeout(15000) });
        } catch (e) {
          writeErr(res, 502,
            `无法连接本地 Index-TTS2 服务（${baseUrl}）。\n${indexStartupHint()}\n原始错误：${String((e && e.message) || e)}`,
            { code: 'host.indexNeedsServer', params: { baseUrl } });
          return;
        }
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          writeErr(res, 502, `Index-TTS2 /api/v1/voices 异常（HTTP ${r.status}）`, { code: 'host.indexVoicesFail', params: { status: r.status } });
          return;
        }
        writeJson(res, 200, data || { voices: [], count: 0 });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const indexUploadDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/index-upload',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const baseUrl = String(parsed.baseUrl || INDEX_TTS2_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const filename = String(parsed.filename || '').split(/[\\/]/).pop();
        const audioBase64 = String(parsed.audioBase64 || '');
        if (!filename || !audioBase64) {
          writeErr(res, 400, 'filename 与 audioBase64 必填', { code: 'host.uploadRequired' });
          return;
        }
        const bytes = Buffer.from(audioBase64, 'base64');
        if (!bytes.length) {
          writeErr(res, 400, '音频内容为空', { code: 'host.uploadEmpty' });
          return;
        }
        // Forward as multipart to the Index-TTS2 service (no extra deps:
        // build the multipart body by hand).
        const boundary = '----dsh-index-' + Date.now().toString(36);
        const head = Buffer.from(
          '--' + boundary + '\r\n' +
          'Content-Disposition: form-data; name="file"; filename="' + filename.replace(/"/g, '_') + '"\r\n' +
          'Content-Type: application/octet-stream\r\n\r\n', 'utf8');
        const tail = Buffer.from('\r\n--' + boundary + '--\r\n', 'utf8');
        let r;
        try {
          r = await fetch(baseUrl + '/api/v1/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary },
            body: Buffer.concat([head, bytes, tail]),
            signal: AbortSignal.timeout(120000)
          });
        } catch (e) {
          writeErr(res, 502, `无法连接本地 Index-TTS2 服务（${baseUrl}）`, { code: 'host.indexNeedsServer', params: { baseUrl } });
          return;
        }
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          writeErr(res, 502, `参考音频上传失败（HTTP ${r.status}）：${(data && (data.detail || data.message)) || r.statusText}`, { code: 'host.indexUploadFail', params: { status: r.status } });
          return;
        }
        writeJson(res, 200, data || { ok: true });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const indexConfigGetDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/index-config',
    async handler(req, res) {
      try {
        if ((req.method || 'GET').toUpperCase() !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed' });
          return;
        }
        const stored = loadHostIndexSettings();
        writeJson(res, 200, { index: { baseUrl: stored.baseUrl || INDEX_TTS2_DEFAULTS.baseUrl } });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const indexConfigPostDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/index-config-save',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const patch = (parsed && parsed.index && typeof parsed.index === 'object') ? parsed.index : parsed;
        if (patch.baseUrl !== undefined && typeof patch.baseUrl === 'string' && patch.baseUrl.trim() !== '') {
          const u = patch.baseUrl.trim();
          if (!/^https?:\/\//i.test(u)) {
            writeJson(res, 400, { error: '服务地址必须是 http(s) URL', i18n: { code: 'host.registryNotUrl', params: {} } });
            return;
          }
        }
        const next = saveHostIndexSettings(patch);
        writeJson(res, 200, { ok: true, index: { baseUrl: next.baseUrl || INDEX_TTS2_DEFAULTS.baseUrl } });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Local CosyVoice service proxy: voices list, prompt-audio upload and
  // service-address persistence. Synthesis itself goes through /speak with
  // provider 'cosyvoice' (custom = shared.cosy), so chunking/cache stay unified.
  const cosyVoicesDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cosy-voices',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const baseUrl = String(q.get('baseUrl') || COSY_DEFAULTS.baseUrl).replace(/\/+$/, '');
        let r;
        try {
          r = await fetch(baseUrl + '/voices', { signal: AbortSignal.timeout(15000) });
        } catch (e) {
          writeErr(res, 502,
            `无法连接本地 CosyVoice 服务（${baseUrl}）。\n${cosyStartupHint()}\n原始错误：${String((e && e.message) || e)}`,
            { code: 'host.cosyNeedsServer', params: { baseUrl } });
          return;
        }
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          writeErr(res, 502, `CosyVoice /voices 异常（HTTP ${r.status}）`, { code: 'host.cosyVoicesFail', params: { status: r.status } });
          return;
        }
        writeJson(res, 200, data || { voices: [], count: 0 });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const cosyUploadDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cosy-upload',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const baseUrl = String(parsed.baseUrl || COSY_DEFAULTS.baseUrl).replace(/\/+$/, '');
        const filename = String(parsed.filename || '').split(/[\\/]/).pop();
        const audioBase64 = String(parsed.audioBase64 || '');
        if (!filename || !audioBase64) {
          writeErr(res, 400, 'filename 与 audioBase64 必填', { code: 'host.uploadRequired' });
          return;
        }
        const bytes = Buffer.from(audioBase64, 'base64');
        if (!bytes.length) {
          writeErr(res, 400, '音频内容为空', { code: 'host.uploadEmpty' });
          return;
        }
        // cosy-server.py takes JSON + base64 directly (no multipart needed).
        let r;
        try {
          r = await fetch(baseUrl + '/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename, audio_base64: bytes.toString('base64') }),
            signal: AbortSignal.timeout(120000)
          });
        } catch (e) {
          writeErr(res, 502, `无法连接本地 CosyVoice 服务（${baseUrl}）`, { code: 'host.cosyNeedsServer', params: { baseUrl } });
          return;
        }
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          writeErr(res, 502, `提示音频上传失败（HTTP ${r.status}）：${(data && (data.detail || data.message)) || r.statusText}`, { code: 'host.cosyUploadFail', params: { status: r.status } });
          return;
        }
        writeJson(res, 200, data || { ok: true });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const cosyConfigGetDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cosy-config',
    async handler(req, res) {
      try {
        if ((req.method || 'GET').toUpperCase() !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed' });
          return;
        }
        const stored = loadHostCosySettings();
        writeJson(res, 200, { cosy: { baseUrl: stored.baseUrl || COSY_DEFAULTS.baseUrl } });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const cosyConfigPostDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cosy-config-save',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const patch = (parsed && parsed.cosy && typeof parsed.cosy === 'object') ? parsed.cosy : parsed;
        if (patch.baseUrl !== undefined && typeof patch.baseUrl === 'string' && patch.baseUrl.trim() !== '') {
          const u = patch.baseUrl.trim();
          if (!/^https?:\/\//i.test(u)) {
            writeJson(res, 400, { error: '服务地址必须是 http(s) URL', i18n: { code: 'host.registryNotUrl', params: {} } });
            return;
          }
        }
        const next = saveHostCosySettings(patch);
        writeJson(res, 200, { ok: true, cosy: { baseUrl: next.baseUrl || COSY_DEFAULTS.baseUrl } });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Google Cloud TTS service settings: GET never echoes the key in full
  // (only apiKeySet + a tail hint); POST sets keys (empty string clears).
  // Project ID is optional and only stored for future official-quota queries.
  const cloudConfigGetDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cloud-config',
    async handler(req, res) {
      try {
        if ((req.method || 'GET').toUpperCase() !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed' });
          return;
        }
        const stored = loadHostCloudSettings();
        const tail = stored.apiKey ? stored.apiKey.slice(-4) : '';
        writeJson(res, 200, {
          cloud: {
            apiKeySet: !!stored.apiKey,
            apiKeyTail: stored.apiKey ? '…' + tail : '',
            projectId: stored.projectId || ''
          }
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const cloudConfigPostDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cloud-config-save',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const patch = (parsed && parsed.cloud && typeof parsed.cloud === 'object') ? parsed.cloud : parsed;
        if (patch.apiKey !== undefined && typeof patch.apiKey === 'string' && patch.apiKey.trim() !== '') {
          if (patch.apiKey.trim().length < 10) {
            writeJson(res, 400, { error: 'API Key 看起来太短，请检查是否粘贴完整', i18n: { code: 'host.cloudKeyBad', params: {} } });
            return;
          }
        }
        const next = saveHostCloudSettings(patch);
        writeJson(res, 200, {
          ok: true,
          cloud: {
            apiKeySet: !!next.apiKey,
            apiKeyTail: next.apiKey ? '…' + next.apiKey.slice(-4) : '',
            projectId: next.projectId || ''
          }
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Local quota ledger: this month's used chars + remaining per tier.
  // Official serviceusage/monitoring queries are opt-in later (needs SA JSON);
  // until then `official.enabled` is false and only local counts are shown.
  const cloudUsageDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cloud-usage',
    async handler(req, res) {
      try {
        if ((req.method || 'GET').toUpperCase() !== 'GET') {
          writeJson(res, 405, { error: 'method not allowed' });
          return;
        }
        writeJson(res, 200, { ok: true, ...getCloudUsageSummary() });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Cloud connectivity test: synthesizes a short probe with the stored key.
  // Does NOT consume the returned audio; counts the probe chars like any read.
  const cloudTestDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/cloud-test',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const stored = loadHostCloudSettings();
        const apiKey = stored.apiKey || '';
        if (!apiKey) {
          writeErr(res, 400, '未配置 API Key（请先粘贴并保存）', { code: 'host.cloudNoKey' });
          return;
        }
        const voice = String((parsed && parsed.voice) || CLOUD_TTS_DEFAULTS.voice);
        const tier = cloudTier(voice);
        const t0 = Date.now();
        try {
          const { bytes, billable } = await cloudWithRetry(
            () => synthesizeCloudPacket('你好，这是一个语音测试。', voice, null, apiKey, 30000)
          );
          try { recordCloudUsage(tier, billable); } catch (e) { /* non-fatal */ }
          writeJson(res, 200, {
            ok: true,
            ms: Date.now() - t0,
            bytes: bytes.length,
            voice,
            tier
          });
        } catch (e) {
          writeRouteError(res, e);
        }
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // GPT-SoVITS provider: only baseUrl is service-class (persisted in the Host
  // file). Synthesis goes through /speak with provider 'gpt-sovits', so
  // chunking/cache stay unified with every other provider.
  const gsvConfigGetDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/gsv-config',
    async handler(req, res) {
      try {
        const stored = loadHostGsvSettings();
        writeJson(res, 200, {
          gsv: { baseUrl: stored.baseUrl || GSV_DEFAULTS.baseUrl }
        });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  const gsvConfigPostDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/gsv-config-save',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const patch = (parsed && parsed.gsv && typeof parsed.gsv === 'object') ? parsed.gsv : parsed;
        if (patch.baseUrl !== undefined && typeof patch.baseUrl === 'string' && patch.baseUrl.trim() !== '') {
          if (!/^https?:\/\//i.test(patch.baseUrl.trim())) {
            writeJson(res, 400, { error: '服务地址必须是 http(s) URL', i18n: { code: 'host.registryNotUrl', params: {} } });
            return;
          }
        }
        const next = saveHostGsvSettings(patch);
        writeJson(res, 200, { ok: true, gsv: { baseUrl: next.baseUrl || GSV_DEFAULTS.baseUrl } });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });
  // One-shot probe from the settings panel: a real /tts synthesis with the
  // values currently in the form (not a stale Host-file fallback).
  const gsvTestDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/gsv-test',
    async handler(req, res) {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = {} as Record<string, any>;
        try { parsed = JSON.parse(body); } catch (e) { /* fall through */ }
        const custom = (parsed && parsed.custom && typeof parsed.custom === 'object') ? parsed.custom : {};
        const probe = '你好，这是一个语音测试。';
        const t0 = Date.now();
        try {
          const p = await synthesizeGsv(probe, '', null, custom);
          const size = existsSync(p) ? readFileSync(p).length : 0;
          try { rmSync(p, { force: true }); } catch (e) { /* temp file only */ }
          const cfg = gsvConfig(custom);
          writeJson(res, 200, {
            ok: true,
            ms: Date.now() - t0,
            bytes: size,
            mediaType: cfg.mediaType,
            splitMethod: pickGsvSplitMethod(probe, cfg.splitMethod)
          });
        } catch (e) {
          writeRouteError(res, e);
        }
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  // Approval-alert queue: the client polls for new items since its cursor and
  // reads them aloud (approval requests interrupt, results announce when idle).
  const notifyDisposer = webServer.register({
    kind: 'exact',
    path: '/dsh-tts-api/notify',
    async handler(req, res) {
      try {
        const q = new URL(req.url || '', 'http://x').searchParams;
        const since = Number(q.get('s') || 0) || 0;
        const items = notifyState.queue
          .filter((i) => i.seq > since)
          .map((i) => ({
            seq: i.seq,
            kind: i.kind,
            toolName: i.toolName,
            reason: i.reason,
            outcome: i.outcome
          }));
        writeJson(res, 200, { items, latest: notifyState.seq });
      } catch (e) {
        writeRouteError(res, e);
      }
    }
  });

  ctx.effect(() => speakDisposer, 'dsh-plugin-tts: speak route');
  ctx.effect(() => audioDisposer, 'dsh-plugin-tts: audio route');
  ctx.effect(() => filesDisposer, 'dsh-plugin-tts: rvc files route');
  ctx.effect(() => nextDisposer, 'dsh-plugin-tts: rvc next route');
  ctx.effect(() => compactDisposer, 'dsh-plugin-tts: rvc compact-index route');
  ctx.effect(() => packsDisposer, 'dsh-plugin-tts: rvc packs route');
  ctx.effect(() => packsInstalledDisposer, 'dsh-plugin-tts: rvc packs-installed route');
  ctx.effect(() => packInstallDisposer, 'dsh-plugin-tts: rvc pack-install route');
  ctx.effect(() => packUninstallDisposer, 'dsh-plugin-tts: rvc pack-uninstall route');
  ctx.effect(() => packProgressDisposer, 'dsh-plugin-tts: rvc pack-progress route');
  ctx.effect(() => rvcConfigGetDisposer, 'dsh-plugin-tts: rvc config route');
  ctx.effect(() => rvcConfigPostDisposer, 'dsh-plugin-tts: rvc config save route');
  ctx.effect(() => indexVoicesDisposer, 'dsh-plugin-tts: index voices route');
  ctx.effect(() => indexUploadDisposer, 'dsh-plugin-tts: index upload route');
  ctx.effect(() => indexConfigGetDisposer, 'dsh-plugin-tts: index config route');
  ctx.effect(() => indexConfigPostDisposer, 'dsh-plugin-tts: index config save route');
  ctx.effect(() => cosyVoicesDisposer, 'dsh-plugin-tts: cosy voices route');
  ctx.effect(() => cosyUploadDisposer, 'dsh-plugin-tts: cosy upload route');
  ctx.effect(() => cosyConfigGetDisposer, 'dsh-plugin-tts: cosy config route');
  ctx.effect(() => cosyConfigPostDisposer, 'dsh-plugin-tts: cosy config save route');
  ctx.effect(() => cloudConfigGetDisposer, 'dsh-plugin-tts: cloud config route');
  ctx.effect(() => cloudConfigPostDisposer, 'dsh-plugin-tts: cloud config save route');
  ctx.effect(() => cloudUsageDisposer, 'dsh-plugin-tts: cloud usage route');
  ctx.effect(() => cloudTestDisposer, 'dsh-plugin-tts: cloud test route');
  ctx.effect(() => gsvConfigGetDisposer, 'dsh-plugin-tts: gsv config route');
  ctx.effect(() => gsvConfigPostDisposer, 'dsh-plugin-tts: gsv config save route');
  ctx.effect(() => gsvTestDisposer, 'dsh-plugin-tts: gsv test route');
  ctx.effect(() => notifyDisposer, 'dsh-plugin-tts: notify route');
  ctx.effect(() => diagnoseDisposer, 'dsh-plugin-tts: diagnose route');
}
