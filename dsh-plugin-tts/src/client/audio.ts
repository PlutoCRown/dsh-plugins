// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { canReadSession } from './archive.js';
import { BrowserSpeechPlayer, BrowserSpeechError } from './browser-speech.js';
import { CLIENT_BUILD } from './build.js';
import { ttsFollow } from './follow.js';
import { t } from './i18n.js';
import { _ttsClearHighlight } from './overlay.js';
import { splitParagraphs } from './paragraphs.js';
import { plainText } from './preprocess.js';
import { shared } from './state.js';
import { notify } from './subscription.js';
import { logDiag, showToast } from './toast.js';

export function clearSpeaking(token) {
  if (token === shared.speakToken) {
    shared.speaking = false;
    shared.currentText = null;
    shared.speakSource = null;
    shared.readSessionId = null;
    shared.chunkProgress = null;
    shared.readingIndex = null;
    shared.readingSentences = null;
    shared.readingSentenceIdx = 0;
    shared.currentJobId = null;
    shared.paused = false;
    shared.rate = 1;
    shared.browserPlayback = null;
    notify();
  }
}

// Orphan sweep: a previous <audio> that still holds OUR audio but is
// neither the managed player nor the spare (e.g. the host remounted
// the overlay mid-read, moving the ref to a fresh element and leaving
// the old one sounding). stopSpeaking()'s pause above cannot reach it,
// so it would keep playing under the new utterance — the residual
// one-off overlap on long reads. Only elements whose current src is our
// own /dsh-tts-audio/ URL are touched; host/page audio is never paused.
export function sweepOrphanTtsAudio() {
  let els = null;
  try {
    if (typeof document === 'undefined' || !document.querySelectorAll)
      return;
    els = document.querySelectorAll('audio');
  } catch (e) {
    return;
  }
  for (const a of els) {
    try {
      if (!a || a === shared.audioEl || a === shared.spareAudioEl)
        continue;
      const src = a.currentSrc || a.getAttribute('src') || '';
      if (src && src.indexOf('/dsh-tts-audio/') >= 0) {
        try {
          a.pause();
        } catch (e) {}
        try {
          a.removeAttribute('src');
        } catch (e) {}
        try {
          a.load();
        } catch (e) {}
      }
    } catch (e) {}
  }
}

export function stopSpeaking() {
  shared.speakToken += 1;
  const browserPlayback = shared.browserPlayback;
  shared.browserPlayback = null;
  browserPlayback?.cancel();
  // Playback generation: every stop/speak bumps playSeq; all audio
  // callbacks (onended/onerror/onended-of-chunks) must match the current
  // generation or drop silently. This kills the "two audios overlap"
  // race where an in-flight play() promise outlives pause()+src-swap.
  shared.playSeq = (shared.playSeq || 0) + 1;
  shared.speaking = false;
  shared.currentText = null;
  shared.speakSource = null;
  shared.readSessionId = null;
  shared.chunkProgress = null;
  shared.readingIndex = null;
  shared.readingSentences = null;
  shared.readingSentenceIdx = 0;
  shared.paused = false;
  shared.rate = 1;
  const el = shared.audioEl;
  if (el) {
    try {
      el.pause();
    } catch (e) {}
    try {
      el.removeAttribute('src');
    } catch (e) {}
    // load() after src removal aborts the in-flight decode/fetch that
    // pause() alone cannot stop (the overlap-race root cause).
    try {
      el.load();
    } catch (e) {}
  }
  const el2 = shared.spareAudioEl;
  if (el2) {
    try {
      el2.pause();
    } catch (e) {}
    try {
      el2.removeAttribute('src');
    } catch (e) {}
    try {
      el2.load();
    } catch (e) {}
  }
  // Sweep remount-orphaned <audio> elements holding our audio (see
  // above): the managed pause cannot reach them. Covers every stop
  // path (button toggle, auto-read off, Esc/S shortcut, new utterance).
  sweepOrphanTtsAudio();
  if (shared.waCleanup) {
    try {
      shared.waCleanup();
    } catch (e) {}
    shared.waCleanup = null;
  }
  // Suspend the shared Web Audio clock too: scheduled-but-unplayed
  // sources are silenced immediately even if a stale cleanup missed them.
  // The next playChunks resumes it on demand.
  if (shared.audioCtx) {
    try {
      if (shared.audioCtx.state === 'running') shared.audioCtx.suspend();
    } catch (e) {}
  }
  // Eagerly cancel the chunked job so the local conversion service
  // stops scheduling new chunks and the Host releases the job promptly
  // (no waiting for the lazy GC). Best-effort, fire-and-forget.
  const job = shared.currentJobId;
  shared.currentJobId = null;
  if (job) {
    try {
      fetch(
        '/dsh-tts-api/chunks?job=' + encodeURIComponent(job) + '&cancel=1',
      ).catch(() => {});
    } catch (e) {}
  }
  notify();
}

export function stopIfSource(source) {
  if (shared.speakSource === source) stopSpeaking();
}

// Edge TTS 端点移除音色（1007）时自愈：prune 掉该音色并回退默认，
// 让用户下次不再选到已失效音色（比反复报错更有用）。只有 Edge 模式适用。
export function pruneRemovedVoice(errorText) {
  const voice = shared.voice;
  const text = String(errorText || '');
  if (!voice || shared.provider !== 'edge-tts') return false;
  if (!/1007|unsupported\s+voice|not\s+support/i.test(text)) return false;
  shared.removedVoices.add(voice);
  shared.voice = 'zh-CN-XiaoxuanNeural';
  notify();
  return true;
}

// ---------- mini player: pause/resume + speed ----------
export const SPEEDS = [1, 1.25, 1.5];

export function formatRate(r) {
  return r === 1 ? '1x' : r + 'x';
}

export function applySpeedToEl() {
  const el = shared.audioEl;
  if (el) {
    try {
      el.playbackRate = shared.rate;
      const el2 = shared.spareAudioEl;
      if (el2) el2.playbackRate = shared.rate;
    } catch (e) {}
  }
}

export function togglePause() {
  shared.paused = !shared.paused;
  if (shared.browserPlayback) {
    if (shared.paused) shared.browserPlayback.pause();
    else shared.browserPlayback.resume();
  } else if (shared.waCleanup) {
    // Web Audio chunked path: suspend/resume the shared context (gapless-safe)
    const ctx = shared.audioCtx;
    if (ctx) {
      if (shared.paused) {
        try {
          ctx.suspend();
        } catch (e) {}
      } else {
        try {
          ctx.resume();
        } catch (e) {}
      }
    }
  } else {
    // single-URL <audio> path
    const el = shared.audioEl;
    if (el) {
      if (shared.paused) {
        try {
          el.pause();
        } catch (e) {}
      } else {
        try {
          el.play().catch(() => {});
        } catch (e) {}
      }
    }
  }
  notify();
}

export function cycleSpeed() {
  if (shared.browserPlayback) return;
  const i = SPEEDS.indexOf(shared.rate);
  shared.rate = SPEEDS[(i < 0 ? 0 : i + 1) % SPEEDS.length];
  applySpeedToEl();
  notify();
}

export async function rpcSpeak(text, voice, provider) {
  // An explicit provider override applies to this utterance only.
  const useProvider = provider || shared.provider;
  const payload = { text, voice, provider: useProvider };
  const pct = (v) => (v === 0 ? 'default' : (v > 0 ? '+' : '') + v + '%');
  if (useProvider === 'breeze') {
    payload.custom = { ...shared.breeze };
  } else if (useProvider === 'index-tts2') {
    // Index-TTS2: timbre comes from the reference audio (shared.index.voice);
    // the `voice` slot is only a fallback when nothing is chosen yet.
    // cleanText: the global "read raw Markdown symbols" switch wins — the
    // engine must not strip the symbols the user explicitly asked to hear,
    // so engine-side cleaning is force-disabled in raw mode.
    payload.custom = Object.assign({}, shared.index, {
      voice: shared.index.voice || voice,
      cleanText: !!shared.index.cleanText && !shared.rawMarkdown,
    });
  } else if (useProvider === 'cosyvoice') {
    // CosyVoice: timbre comes from the prompt audio (shared.cosy.voice);
    // the `voice` slot is only a fallback when nothing is chosen yet.
    // speed/seed travel in custom; no Edge prosody needed.
    payload.custom = Object.assign({}, shared.cosy, {
      voice: shared.cosy.voice || voice,
    });
  } else if (useProvider === 'gpt-sovits') {
    // GPT-SoVITS: native /tts knobs travel in custom; the service
    // address is layered (UI pref + Host file) and resolved host-side.
    // No Edge prosody — speed_factor is the engine's own knob.
    payload.custom = Object.assign({}, shared.gsv);
  } else if (useProvider === 'google-cloud-tts') {
    // Cloud: voice is the Cloud voice id; rate/pitch/volume reuse the
    // same sliders as Edge (no extra controls). The API key NEVER
    // travels through payload/custom — the Host reads it from its file.
    payload.voice = shared.cloud.voice || voice;
    payload.custom = { voice: shared.cloud.voice || voice };
    payload.prosody = {
      rate: pct(shared.prosody.rate),
      pitch: pct(shared.prosody.pitch),
      volume: pct(shared.prosody.volume),
    };
  } else {
    payload.prosody = {
      rate: pct(shared.prosody.rate),
      pitch: pct(shared.prosody.pitch),
      volume: pct(shared.prosody.volume),
    };
  }
  // Edge-only backstop: the Host caps an Edge synthesis at 45s, so abort
  // above that instead of hanging forever on a blackholed endpoint.
  // Other providers (index/cosy/cloud) can legitimately take minutes
  // on first model load — never abort those here.
  const edgeOnly = useProvider === 'edge-tts';
  const ctrl = edgeOnly ? new AbortController() : null;
  const timer = edgeOnly
    ? setTimeout(() => {
        try {
          ctrl.abort();
        } catch (e) {}
      }, 55000)
    : null;
  const t0 = Date.now();
  const logSpeak = (ok, error, extra) =>
    logDiag(
      Object.assign(
        {
          kind: 'speak',
          provider: useProvider,
          voice,
          textLen: String(text).length,
          ms: Date.now() - t0,
          ok: !!ok,
          error: String(error || '').slice(0, 200),
        },
        extra || {},
      ),
    );
  try {
    const response = await fetch('/dsh-tts-api/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(edgeOnly ? { signal: ctrl.signal } : {}),
    });
    const result = await response.json();
    logSpeak(!(result && result.error), result && result.error, {
      cached: !!(result && result.cached),
    });
    return result;
  } catch (e) {
    if (edgeOnly && e && e.name === 'AbortError') {
      logSpeak(false, 'abort-timeout-55s');
      throw new Error(t('err.synthTimeout'));
    }
    logSpeak(false, (e && e.message) || e);
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchNextChunk(jobId, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 200000);
  try {
    const r = await fetch(
      '/dsh-tts-api/chunks?job=' + encodeURIComponent(jobId),
      {
        signal: ctrl.signal,
      },
    );
    return await r.json().catch(() => ({ done: true }));
  } catch (e) {
    return { done: true, error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

// Web Audio chunk player: decodes each chunk into an AudioBuffer and
// schedules the sources back-to-back on the sample clock
// (start(prevEnd) — sample-accurate, gapless by construction). The server
// already trims per-chunk edge silence; decoding stays 2 buffers ahead so
// the chain never falls behind.
export async function playChunks(
  jobId,
  initialUrls,
  total,
  token,
  onError,
) {
  // Capture the generation SYNCHRONOUSLY at entry: anything below may
  // await (ctx.resume), during which stopSpeaking()+speakText can bump
  // playSeq. Capturing after the await would adopt the NEW utterance's
  // generation and blind the seq guard below (stale chain overlapping
  // the fresh one on long chunked reads).
  const mySeq = shared.playSeq || 0;
  const stale = () =>
    token !== shared.speakToken || shared.playSeq !== mySeq;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC)
    return playChunksAudio(jobId, initialUrls, total, token, onError);
  if (stale()) return;
  let ctx = shared.audioCtx;
  if (!ctx) {
    try {
      ctx = shared.audioCtx = new AC();
    } catch (e) {
      return playChunksAudio(jobId, initialUrls, total, token, onError);
    }
  }
  if (stale()) return;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch (e) {
      /* keep going; start() clamps to currentTime */
    }
    // A stop/start during the resume await leaves this chain stale:
    // return WITHOUT touching the context or shared handles — the fresh
    // chain owns them now (resuming/suspending here would flip the new
    // utterance's clock).
    if (stale()) return;
  } else if (stale()) return;
  // Indexed queue: slots are filled BY CHUNK INDEX so out-of-order
  // fetch resolutions can never reorder playback. The Host converts
  // chunks serially (job.tail), but network resolve order is not
  // guaranteed — push-on-resolve used to scramble the order.
  const queue = new Array(total);
  for (let i = 0; i < initialUrls.length && i < total; i++)
    queue[i] = initialUrls[i];
  let cursor = 0; // next queue index to decode (strictly in order)
  let fetched = initialUrls.length; // next chunk index to request
  let completed = false; // host reported no more chunks
  let inFlight = null;
  let nextStart = ctx.currentTime + 0.05; // schedule cursor (sample clock)
  let decoded = 0; // sources scheduled
  let played = 0; // sources that ended
  let finished = false;
  const sources = new Set();
  let master = null;
  try {
    master = ctx.createGain();
    master.connect(ctx.destination);
  } catch (e) {
    return playChunksAudio(jobId, initialUrls, total, token, onError);
  }
  const setProgress = (index) => {
    shared.chunkProgress = { index: Math.min(index, total), total };
    shared.readingIndex = Math.min(index, total);
    // Block-start timestamp: lets the scroll-follow heartbeat
    // interpolate a smooth in-chunk ratio instead of jumping per chunk.
    shared.chunkStartedAt = Date.now();
    notify();
  };
  const requestNext = () => {
    if (completed || inFlight || fetched >= total) return;
    const want = fetched++;
    inFlight = fetchNextChunk(jobId, token)
      .then((r) => {
        inFlight = null;
        if (token !== shared.speakToken || shared.playSeq !== mySeq)
          return;
        if (r && r.url) queue[want] = r.url;
        else if (r && r.skipped) {
          // Host skipped a bad chunk after retry: mark the slot as
          // intentionally empty (not missing) so playback continues in
          // order; surface a non-fatal toast with the segment number.
          queue[want] = false;
          if (typeof onError === 'function')
            onError(
              t('err.chunkSkip') + ' (' + r.skipped + '/' + total + ')',
            );
        } else if (r && r.error) {
          completed = true;
          if (typeof onError === 'function')
            onError(t('err.chunkFail') + r.error);
        } else {
          completed = true;
          // Silent early end (GC'd/unknown job, cancelled Host job):
          // without this the player spins on "synthesizing…" forever
          // with no trace. Only fires when indices never arrived — a
          // clean drain has every queue slot filled.
          let served = 0;
          for (let i = 0; i < total; i++)
            if (queue[i] !== undefined) served++;
          if (served < total) {
            try {
              logDiag({
                kind: 'chunk-early-done',
                text:
                  'job ' +
                  jobId +
                  ' ended with ' +
                  served +
                  '/' +
                  total +
                  ' chunks served',
              });
            } catch (e) {}
            if (typeof onError === 'function')
              onError(
                t('err.chunkFail') + ' (' + served + '/' + total + ')',
              );
          }
        }
      })
      .catch(() => {
        inFlight = null;
        completed = true;
      });
  };
  const decode = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await ctx.decodeAudioData(await r.arrayBuffer());
  };
  // Cross-chain live-source registry: a single chain schedules strictly
  // back-to-back (start == previous end), so any time-overlap between
  // entries of DIFFERENT generations is a genuine double-audio event.
  // Same-generation entries are skipped; exact-boundary touches are not
  // flagged (0.05s tolerance). Diagnostic only: logs the two chain
  // generations to console + window for bug reports, never touches audio.
  const live = shared.waLive || (shared.waLive = new Set());
  if (live.size > 64) {
    try {
      const now = ctx.currentTime;
      for (const e of live) {
        if (e.end < now - 5) live.delete(e);
      }
    } catch (e) {}
  }
  const detectOverlap = (start, end) => {
    try {
      for (const e of live) {
        if (e.seq === mySeq) continue;
        if (e.start < end - 0.05 && start < e.end - 0.05) {
          const info = {
            at: Date.now(),
            build: CLIENT_BUILD,
            seqA: e.seq,
            seqB: mySeq,
            aStart: e.start,
            aEnd: e.end,
            bStart: start,
            bEnd: end,
          };
          try {
            window.__dshTtsOverlap = info;
          } catch (err) {}
          try {
            console.warn('[tts] overlapping playback detected', info);
          } catch (err) {}
          break;
        }
      }
    } catch (e) {}
  };
  const schedule = (buf) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Fixed rate: NEVER stretch/slow a chunk to buy synthesis time.
    // playbackRate on AudioBufferSourceNode is varispeed (pitch drops
    // with speed, ~0.85x = nearly 3 semitones down = "voice gets
    // thicker"). The watchdog below only flips the "synthesizing…"
    // text; timing gaps are absorbed by the 200ms poll loop.
    src.playbackRate.value = shared.rate || 1; // mini-player speed
    src.connect(master);
    // Starvation clamp: when synthesis runs slower than playback
    // (local CosyVoice RTF > 1 sustained: ~12s synth for ~9s audio),
    // nextStart falls behind the sample clock. start() with a past time
    // plays IMMEDIATELY, but the bookkeeping still advances from the
    // past time — so the NEXT chunk is scheduled before this one truly
    // ends and the tails overlap, worse with every late chunk. Clamp to
    // now: a starved chunk becomes a tiny gap instead of an overlap;
    // exact gapless resumes once synthesis catches up.
    const start = Math.max(nextStart, ctx.currentTime + 0.02);
    const end = start + buf.duration / (src.playbackRate.value || 1); // wall-clock-consistent
    detectOverlap(start, end);
    src.start(start);
    nextStart = end;
    sources.add(src);
    const entry = { seq: mySeq, start, end };
    live.add(entry);
    const k = decoded;
    src.onended = () => {
      sources.delete(src);
      live.delete(entry);
      if (token !== shared.speakToken || shared.playSeq !== mySeq) return;
      played++;
      setProgress(k + 2);
      if (played >= total) finish();
    };
    decoded++;
  };
  const cleanup = () => {
    for (const s of sources) {
      try {
        s.stop();
      } catch (e) {}
    }
    sources.clear();
    try {
      for (const e of live) {
        if (e.seq === mySeq) live.delete(e);
      }
    } catch (e) {}
    try {
      master.disconnect();
    } catch (e) {}
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    if (shared.waCleanup === cleanup) shared.waCleanup = null;
    cleanup();
    if (token === shared.speakToken && shared.playSeq === mySeq)
      clearSpeaking(token);
  };
  shared.waCleanup = () => {
    if (finished) return;
    finished = true;
    if (shared.waCleanup === cleanup) shared.waCleanup = null;
    cleanup();
  };
  // Entry guards above all ran before any shared mutation, but a stop
  // racing the master-Gain creation still lands here: re-check before
  // claiming shared.waCleanup / emitting progress for a dead chain.
  if (stale()) return;
  try {
    setProgress(1);
    while (
      token === shared.speakToken &&
      shared.playSeq === mySeq &&
      !finished
    ) {
      if (total - cursor >= 2) requestNext(); // top up URL queue
      if (
        cursor < total &&
        queue[cursor] !== undefined &&
        decoded - played < 2
      ) {
        if (queue[cursor] === false) {
          // skipped chunk (Host retry exhausted): count it as played so
          // the chain advances without a gap in progress numbering.
          cursor++;
          played++;
          setProgress(cursor + 1 > total ? total : cursor + 1);
          if (played >= total) finish();
          continue;
        }
        const url = queue[cursor++];
        try {
          const buf = await decode(url);
          if (token !== shared.speakToken || shared.playSeq !== mySeq)
            break;
          schedule(buf);
        } catch (e) {
          if (typeof onError === 'function')
            onError(t('err.audioDecode') + String((e && e.message) || e));
          break;
        }
        continue;
      }
      requestNext();
      // Watchdog: next chunk still missing while audio is in flight
      // (played < decoded) -> show "synthesizing…" instead of going
      // silent. Text-only: playback rate is never touched (varispeed
      // would deepen the timbre).
      if (
        !finished &&
        played < decoded &&
        cursor < total &&
        queue[cursor] === undefined &&
        !completed
      ) {
        shared.stalling = true;
        notify();
      } else if (shared.stalling) {
        shared.stalling = false;
        notify();
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  } finally {
    shared.stalling = false;
    finish();
  }
}

// Fallback chunk player (no Web Audio): two <audio> elements ping-pong;
// the next chunk's data preloads during the current chunk's playback.
export async function playChunksAudio(
  jobId,
  initialUrls,
  total,
  token,
  onError,
) {
  const mySeq = shared.playSeq || 0;
  // Stale entry (a stop/start raced the async fallback hop from
  // playChunks): never append an orphan <audio> to the DOM nor claim
  // the shared spare for a dead chain.
  if (token !== shared.speakToken || shared.playSeq !== mySeq) return;
  const elA = shared.audioEl;
  const elB = document.createElement('audio');
  elB.preload = 'auto';
  elB.className = 'dsh-tts-hidden';
  document.body.appendChild(elB);
  shared.spareAudioEl = elB;
  // Indexed queue (same ordering guarantee as the Web Audio path).
  const queue = new Array(total);
  for (let i = 0; i < initialUrls.length && i < total; i++)
    queue[i] = initialUrls[i];
  let cursor = 0;
  let fetched = initialUrls.length;
  let completed = false; // host reported no more chunks
  let inFlight = null;
  let cur = elA;
  let spare = elB;
  const setProgress = (index) => {
    shared.chunkProgress = { index, total };
    shared.readingIndex = index;
    // Block-start timestamp for smooth in-chunk scroll interpolation.
    shared.chunkStartedAt = Date.now();
    notify();
  };
  const requestNext = () => {
    if (completed || inFlight || fetched >= total) return;
    const want = fetched++;
    inFlight = fetchNextChunk(jobId, token)
      .then((r) => {
        inFlight = null;
        if (token !== shared.speakToken || shared.playSeq !== mySeq)
          return;
        if (r && r.url) queue[want] = r.url;
        else if (r && r.skipped) {
          // Host skipped a bad chunk after retry: mark the slot as
          // intentionally empty (not missing) so playback continues in
          // order; surface a non-fatal toast with the segment number.
          queue[want] = false;
          if (typeof onError === 'function')
            onError(
              t('err.chunkSkip') + ' (' + r.skipped + '/' + total + ')',
            );
        } else if (r && r.error) {
          completed = true;
          if (typeof onError === 'function')
            onError(t('err.chunkFail') + r.error);
        } else {
          completed = true;
          // Silent early end (GC'd/unknown job, cancelled Host job):
          // without this the player spins on "synthesizing…" forever
          // with no trace. Only fires when indices never arrived — a
          // clean drain has every queue slot filled.
          let served = 0;
          for (let i = 0; i < total; i++)
            if (queue[i] !== undefined) served++;
          if (served < total) {
            try {
              logDiag({
                kind: 'chunk-early-done',
                text:
                  'job ' +
                  jobId +
                  ' ended with ' +
                  served +
                  '/' +
                  total +
                  ' chunks served',
              });
            } catch (e) {}
            if (typeof onError === 'function')
              onError(
                t('err.chunkFail') + ' (' + served + '/' + total + ')',
              );
          }
        }
      })
      .catch(() => {
        inFlight = null;
        completed = true;
      });
  };
  const playOne = (url, index) =>
    new Promise((resolve) => {
      if (token !== shared.speakToken) return resolve();
      setProgress(index);
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        cur.onended = null;
        cur.onerror = null;
        clearInterval(cancelCheck);
        resolve();
      };
      cur.onended = () => {
        if (shared.playSeq === mySeq) fin();
        else {
          clearInterval(cancelCheck);
          resolve();
        }
      };
      cur.onerror = () => {
        fin();
        if (shared.playSeq === mySeq && typeof onError === 'function')
          onError(t('err.chunkSkip'));
      };
      // FIX: poll for token cancellation so stopSpeaking() doesn't
      // leave this Promise hanging forever (audio paused → onended
      // never fires → playOne stuck → finally block never runs →
      // DOM leak + potential overlapping audio on next speakText).
      // Generation-gated too: a newer utterance bumps playSeq, so the
      // stale chain resolves without ever starting audio on the shared
      // element the fresh chain now owns.
      const cancelCheck = setInterval(() => {
        if (token !== shared.speakToken || shared.playSeq !== mySeq) fin();
      }, 150);
      if (cur.getAttribute('src') !== url) {
        cur.src = url;
        cur.load();
      }
      try {
        cur.playbackRate = shared.rate || 1;
      } catch (e) {}
      cur.play().catch(fin);
    });
  try {
    while (token === shared.speakToken && shared.playSeq === mySeq) {
      if (total - cursor >= 2) requestNext(); // top up while comfortably buffered
      if (cursor < total && queue[cursor] !== undefined) {
        if (queue[cursor] === false) {
          // skipped chunk: advance silently (toast already shown at fetch)
          cursor++;
          setProgress(Math.min(cursor + 1, total));
          continue;
        }
        const url = queue[cursor];
        const after = queue[cursor + 1];
        // preload the NEXT chunk's audio into the spare element while the
        // current chunk plays (full chunk-duration of lead time)
        if (after && spare.getAttribute('src') !== after) {
          spare.src = after;
          spare.load();
          try {
            spare.playbackRate = shared.rate || 1;
          } catch (e) {}
        }
        await playOne(url, cursor + 1);
        // swap: the buffered spare becomes the player; the just-finished
        // element becomes the next preload target
        const t = cur;
        cur = spare;
        spare = t;
        cursor++;
        continue;
      }
      requestNext();
      if (!inFlight) break; // nothing buffered, nothing coming
      await new Promise((r) => setTimeout(r, 200));
    }
  } finally {
    if (token === shared.speakToken && shared.playSeq === mySeq)
      clearSpeaking(token);
    try {
      elB.pause();
    } catch (e) {}
    try {
      elB.removeAttribute('src');
    } catch (e) {}
    try {
      elB.load();
    } catch (e) {}
    try {
      if (elB.parentNode) document.body.removeChild(elB);
    } catch (e) {}
    // Only release the shared spare when it is still ours: an older
    // chain's finally must never null out a newer chain's spare (that
    // orphaned the fresh spare from stopSpeaking() and leaked audio).
    if (shared.spareAudioEl === elB) shared.spareAudioEl = null;
  }
}

function browserErrorText(error) {
  const code = error instanceof BrowserSpeechError ? error.code : 'synthesis-failed';
  if (code === 'unsupported') return t('browser.unsupported');
  if (code === 'voice-unavailable') return t('browser.voiceMissing');
  if (code === 'not-allowed') return t('browser.activationRequired');
  return t('browser.failed', { reason: code });
}

async function speakBrowser(text, token, onError) {
  const player = new BrowserSpeechPlayer();
  shared.browserPlayback = player;
  const owned = () => token === shared.speakToken && shared.browserPlayback === player;
  let failed;
  const failure = (error) => {
    if (!owned()) return;
    failed = browserErrorText(error);
    clearSpeaking(token);
    if (typeof onError === 'function') onError(failed);
  };
  try {
    await player.start(text, { ...shared.browser }, {
      progress(index, total) {
        if (!owned()) return;
        shared.chunkProgress = { index, total };
        shared.readingIndex = index;
        shared.chunkStartedAt = Date.now();
        notify();
      },
      ended() {
        if (owned()) clearSpeaking(token);
      },
      error: failure,
    });
    if (token !== shared.speakToken) return { ok: false, error: 'interrupted' };
    return failed ? { ok: false, error: failed } : { ok: true, browser: true };
  } catch (error) {
    if (token !== shared.speakToken) return { ok: false, error: 'interrupted' };
    failure(error);
    return { ok: false, error: failed };
  }
}

export async function speakText(
  rawText: string,
  source?: string,
  onError?: (error: unknown) => void,
  opts?: Record<string, unknown>,
) {
  const trimmed = plainText(rawText);
  if (!trimmed) return { ok: false, error: 'empty text' };
  // The session this read belongs to (null = session-less read). The
  // guard refuses a read whose session was archived: its conversation is
  // gone from the workspace, so reading on speaks for text the user can
  // no longer see.
  const sessionId = (opts && opts.sessionId) || null;
  if (!canReadSession(sessionId)) {
    if (typeof onError === 'function') onError(t('read.archivedSession'));
    return { ok: false, error: 'archived session' };
  }
  if (shared.speaking && shared.currentText === trimmed) {
    stopSpeaking();
    return { ok: true, stopped: true };
  }
  stopSpeaking();
  const token = ++shared.speakToken;
  shared.speaking = true;
  shared.currentText = trimmed;
  shared.speakSource = source || 'manual';
  shared.readSessionId = sessionId;
  shared.readingSentences = splitParagraphs(rawText);
  shared.readingSentenceIdx = 0;
  // Single-file reads (short Edge/Index/CosyVoice texts) never enter the
  // chunked queue below, so without an initial value chunkProgress /
  // readingIndex stay null forever -> overlay stays hidden and the
  // scroll-follow guard bails out. Seed a 1/1 progress immediately so
  // the overlay, scroll-follow and click-to-pause work for EVERY read;
  // the chunked branch overwrites this with the real total.
  shared.chunkProgress = { index: 1, total: 1 };
  shared.readingIndex = 1;
  shared.chunkSpans = null; // exact block spans arrive with chunked jobs (P1-3)
  // Playback-start timestamp for smooth scroll interpolation.
  shared.chunkStartedAt = Date.now();
  // Follow engaged fresh; centre-once only for click-initiated reads —
  // auto-read must never yank the view away from what the user reads.
  ttsFollow.latched = true;
  try {
    _ttsClearHighlight();
  } catch (e) {}
  shared.readingCenterOnce = source === 'manual';
  // New utterance: drop the previous message anchor (button clicks
  // re-anchor below; auto-read resolves on first successful lookup).
  shared.readingMsgEl = null;
  notify();
  // An override applies only to this utterance.
  const provider = (opts && opts.provider) || shared.provider;
  const voice = (opts && opts.voice) || shared.voice;
  if (provider === 'browser') return speakBrowser(trimmed, token, onError);
  try {
    let result = await rpcSpeak(trimmed, voice, provider);
    if (token !== shared.speakToken)
      return { ok: false, error: 'interrupted' };
    if (!result || result.error) {
      const errText = String(
        (result && result.error) || t('err.synthFailShort'),
      );
      const pruned = pruneRemovedVoice(errText);
      clearSpeaking(token);
      console.error('[tts] synthesize failed:', errText);
      if (pruned && typeof onError === 'function')
        onError(t('voice.removed'));
      else if (typeof onError === 'function') onError(errText);
      return { ok: false, error: errText };
    }
    const el = shared.audioEl;
    if (!el) {
      clearSpeaking(token);
      return { ok: false, error: 'audio unavailable' };
    }
    // Long text read -> chunked progressive playback queue.
    if (Array.isArray(result.chunks) && result.chunks.length) {
      const total = result.total || result.chunks.length;
      shared.currentJobId = result.jobId || null;
      shared.chunkSpans = Array.isArray(result.spans)
        ? result.spans
        : null;
      shared.chunkProgress = { index: 1, total };
      notify();
      // Prewarm skips happened during /speak (not at /chunks time),
      // so the queue holes below would be walked over silently without
      // this: surface each one now like any on-demand skip.
      if (Array.isArray(result.skipped)) {
        for (const n of result.skipped) {
          if (typeof onError === 'function')
            onError(t('err.chunkSkip') + ' (' + n + '/' + total + ')');
        }
      }
      playChunks(result.jobId, result.chunks, total, token, onError);
      return { ok: true, chunked: true, total };
    }
    shared.currentJobId = null;
    // Generation-guarded callbacks: a stale onended/onerror from the
    // previous utterance must not touch the new playback state.
    const mySeq = shared.playSeq || 0;
    el.onended = () => {
      if (shared.playSeq === mySeq) clearSpeaking(token);
    };
    el.onerror = () => {
      if (shared.playSeq !== mySeq) return;
      clearSpeaking(token);
      if (typeof onError === 'function') onError(t('err.audioLoadRetry'));
    };
    el.src = result.url;
    try {
      el.playbackRate = shared.rate;
    } catch (e) {}
    try {
      await el.play();
    } catch (e) {
      clearSpeaking(token);
      console.error('[tts] play failed:', String(e));
      if (typeof onError === 'function') onError(errTextOf(e));
      return { ok: false, error: String((e && e.message) || e) };
    }
    // A stop/start during the play() pending window leaves this
    // continuation stale: report interrupted so callers (preview state)
    // never treat an orphaned play as the active utterance's success.
    if (token !== shared.speakToken || shared.playSeq !== mySeq) {
      return { ok: false, error: 'interrupted' };
    }
    return { ok: true };
  } catch (e) {
    const errText2 = String((e && e.message) || e);
    console.error('[tts] rpc failed:', errText2);
    const pruned = pruneRemovedVoice(errText2);
    clearSpeaking(token);
    if (pruned && typeof onError === 'function')
      onError(t('voice.removed'));
    else if (typeof onError === 'function') onError(errText2);
    return { ok: false, error: errText2 };
  }
}

export function errTextOf(e) {
  const s = String((e && e.message) || e || '');
  return s || t('err.audioLoadRetry');
}

// Export the synthesized audio of a message as a downloadable file. Uses
// the same in-session cache so a just-read message downloads instantly.
// Long Index/CosyVoice chunked reads have no single audio file yet -> unsupported.
export async function downloadText(rawText, onError) {
  if (shared.provider === 'browser') {
    if (typeof onError === 'function') onError(t('browser.noDownload'));
    return;
  }
  const plain = plainText(rawText);
  if (!plain) return;
  // Long Index/CosyVoice reads are chunked with no single output file yet; skip
  // rather than starting a wasteful probe+prewarm conversion job on the
  // Host. Cloud chunked jobs likewise have no single file (packets are
  // billed per packet, so re-synthesizing for download would double-bill).
  if (
    (shared.provider === 'index-tts2' ||
      shared.provider === 'cosyvoice' ||
      shared.provider === 'google-cloud-tts' ||
      shared.provider === 'gpt-sovits') &&
    plain.length > 60
  ) {
    if (typeof onError === 'function') onError(t('download.notSupported'));
    return;
  }
  try {
    const result = await rpcSpeak(plain, shared.voice);
    if (result && result.error) {
      if (typeof onError === 'function')
        onError(t('download.fail') + result.error);
      return;
    }
    if (result && result.url) {
      const a = document.createElement('a');
      a.href = result.url + '?download=1';
      a.download =
        shared.provider === 'index-tts2' || shared.provider === 'cosyvoice'
          ? 'dsh-tts.wav'
          : shared.provider === 'gpt-sovits'
            ? 'dsh-tts.' + (shared.gsv.mediaType || 'wav')
            : 'dsh-tts.mp3';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    if (result && Array.isArray(result.chunks)) {
      if (typeof onError === 'function')
        onError(t('download.notSupported'));
      return;
    }
    if (typeof onError === 'function')
      onError(t('download.fail') + ((result && result.error) || '?'));
  } catch (e) {
    if (typeof onError === 'function')
      onError(t('download.fail') + String((e && e.message) || e));
  }
}
