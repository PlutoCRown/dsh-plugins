// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import os from 'node:os';
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import tls from 'node:tls';
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { hostErr } from './http.js';


// ---------------------------------------------------------------------------
// Voice packs: registry manifest + download + sha256-verified install.
// Packs install into ~/.dsh/tts-rvc/packs/<packId>/ (<packId>.pth + <packId>.index).
// ---------------------------------------------------------------------------

export const PACK_FILE = 'installed.json';

export function packsDir() {
  return process.env.DSH_TTS_PACKS_DIR || path.join(os.homedir(), '.dsh', 'tts-rvc', 'packs');
}

export function installedPacks() {
  let data = {} as Record<string, any>;
  try {
    data = JSON.parse(readFileSync(path.join(packsDir(), PACK_FILE), 'utf8'));
  } catch (e) {
    return {};
  }
  // reconcile: drop entries whose model file no longer exists (user deleted it)
  let changed = false;
  for (const [id, e] of Object.entries(data)) {
    if (!e || !e.modelPath || !existsSync(e.modelPath)) {
      delete data[id];
      changed = true;
    }
  }
  if (changed) saveInstalledPacks(data);
  return data;
}

export function saveInstalledPacks(data) {
  try {
    mkdirSync(packsDir(), { recursive: true });
    writeFileSync(path.join(packsDir(), PACK_FILE), JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort */ }
}

export async function fetchManifest(registry, proxy) {
  const url = String(registry || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) throw hostErr('仓库地址必须是 http(s) URL', 'host.registryNotUrl', { url });
  const manifestUrl = url + '/manifest.json';
  const raw = await withRetry(
    () => proxy ? downloadViaProxy(manifestUrl, proxy, { timeoutMs: 60000 }) : fetchBytes(manifestUrl, 60000),
    '清单',
  );
  let data = null;
  try { data = JSON.parse(raw.toString('utf8')); } catch (e) { /* fall through */ }
  if (!data) throw hostErr('清单格式无效', 'host.manifestInvalid');
  if (!Array.isArray(data.packs)) throw hostErr('清单格式无效（缺少 packs 数组）', 'host.manifestNoPacks');
  return { url, data };
}


/** Minimal HTTP(S) download through an HTTP proxy (CONNECT tunnel), no deps. */
export function downloadViaProxy(targetUrl, proxyUrl, opts = {} as Record<string, any>) {
  const { timeoutMs = 900000, onChunk = null } = opts;
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const p = new URL(proxyUrl);
    const isHttps = u.protocol === 'https:';
    const port = u.port || (isHttps ? 443 : 80);
    const connectPath = u.hostname + ':' + port;
    let settled = false;
    const fail = (e) => { if (!settled) { settled = true; reject(e); } };
    const creq = httpRequest({
      host: p.hostname,
      port: p.port || 80,
      method: 'CONNECT',
      path: connectPath,
      headers: { Host: connectPath, 'Proxy-Connection': 'Keep-Alive' }
    });
    const timer = setTimeout(() => { try { creq.destroy(); } catch (e) {} fail(new Error('代理连接超时')); }, 30000);
    creq.on('connect', (res, socket) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) { try { socket.destroy(); } catch (e) {} fail(new Error('代理 CONNECT ' + res.statusCode)); return; }
      const wire = isHttps ? tls.connect({ socket, servername: u.hostname }) : socket;
      wire.on('error', fail);
      const req = (isHttps ? httpsRequest : httpRequest)({
        createConnection: () => wire,
        host: u.hostname,
        port,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Host: u.host, Connection: 'close' }
      }, (r) => {
        if (r.statusCode < 200 || r.statusCode >= 300) {
          r.resume();
          fail(new Error('HTTP ' + r.statusCode));
          return;
        }
        const chunks = [];
        const total = Number(r.headers['content-length']) || 0;
        let done = 0;
        r.on('data', (c) => {
          chunks.push(c);
          done += c.length;
          if (onChunk) onChunk(c, done, total);
        });
        r.on('end', () => { settled = true; resolve(Buffer.concat(chunks)); });
        r.on('error', fail);
      });
      req.on('error', fail);
      req.end();
    });
    creq.on('error', (e) => { clearTimeout(timer); fail(e); });
    creq.end();
  });
}


/** Simple fetch-body helper with AbortSignal timeout (direct connection). */
export async function fetchBytes(url, timeoutMs) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}


/** Retry a network call a few times (slow/flaky connections self-heal). */
export async function withRetry(fn, label, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw hostErr(`${label} 下载失败：${String((lastErr && lastErr.message) || lastErr)}`, "host.downloadFailed", { label });
}


/** Resolve a possibly-relative manifest URL against the registry base. */
export function resolvePackUrl(base, u) {
  const s = String(u || '').trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : base + '/' + s.replace(/^\/+/, '');
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}


// --- pack-install progress (client polls GET /rvc-pack-progress?key=) -------
export const packProgress = new Map();

 // key -> { phase, done, total, startedAt, finished? }

export function setPackProgress(key, patch) {
  if (!key) return;
  const p = packProgress.get(key) || { phase: '准备', phaseKey: 'prepare', done: 0, total: 0, startedAt: Date.now() };
  Object.assign(p, patch);
  packProgress.set(key, p);
}


/** Mark the install finished (entry stays a while so the client sees 100%). */
export function finishPackProgress(key) {
  if (!key) return;
  const p = packProgress.get(key);
  if (p) p.finished = true;
}


/** Stream-download with incremental sha256 + progress; returns the full bytes. */
export async function downloadStream(url, expectedSha256, expectedSize, label, onProgress, proxy) {
  return withRetry(async () => {
    const hash = createHash('sha256');
    let bytes;
    if (proxy) {
      bytes = await downloadViaProxy(url, proxy, {
        timeoutMs: 1200000,
        onChunk: (c, done, total) => {
          hash.update(c);
          if (onProgress) onProgress(done, total || done);
        },
      });
    } else {
      const r = await fetch(url, { signal: AbortSignal.timeout(1200000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const total = Number(r.headers.get('content-length')) || 0;
      if (!r.body) throw hostErr('下载流不可用', 'host.downloadStreamUnavailable');
      const reader = r.body.getReader();
      const chunks = [];
      let done = 0;
      for (;;) {
        const { done: d, value } = await reader.read();
        if (d) break;
        chunks.push(Buffer.from(value));
        hash.update(value);
        done += value.length;
        if (onProgress) onProgress(done, total || done);
      }
      bytes = Buffer.concat(chunks);
    }
    if (expectedSize && bytes.length !== expectedSize) {
      throw hostErr(`大小不符（期望 ${expectedSize}，实际 ${bytes.length}）`, "host.sizeMismatch", { expected: expectedSize, actual: bytes.length });
    }
    if (expectedSha256) {
      const actual = hash.digest('hex');
      if (actual !== String(expectedSha256).toLowerCase()) {
        throw hostErr(`sha256 校验失败（期望 ${expectedSha256}，实际 ${actual}）`, "host.sha256Mismatch");
      }
    }
    return bytes;
  }, label);
}

export async function installPack(registry, packId, indexId, progressKey, proxy) {
  const { url: base, data } = await fetchManifest(registry);
  const pack = data.packs.find((p) => p && p.id === packId);
  if (!pack) throw hostErr(`仓库中没有音色包 ${packId}`, "host.packNotFound", { packId });
  const stem = String(packId).replace(/[^\w.-]/g, '_');
  const dir = path.join(packsDir(), stem);
  const model = pack.model;
  if (!model || !model.url) throw hostErr('音色包缺少模型文件', 'host.packNoModel');
  // index variants: `indexes` array (preferred) or legacy single `index`
  let indexes = Array.isArray(pack.indexes) && pack.indexes.length
    ? pack.indexes.slice()
    : (pack.index ? [{ id: 'default', name: '默认索引', ...pack.index }] : []);
  const chosen = indexes.find((i) => i.id === indexId) || indexes[0] || null;
  const modelUrl = resolvePackUrl(base, model.url);
  const indexUrl = chosen ? resolvePackUrl(base, chosen.url) : '';
  const installed = installedPacks();
  const current = installed[packId] || {};
  // installed files keep the pack id in their name so the browse picker can
  // tell voices apart (e.g. guanguanV1.pth / guanguanV1.index)
  const modelPath = path.join(dir, stem + '.pth');
  const indexPath = indexUrl ? path.join(dir, stem + '.index') : '';
  const variants = indexes.map((i) => ({ id: i.id, name: i.name || i.id, size: i.size || 0 }));
  const modelUpToDate = current.version === pack.version && current.modelSha256 === model.sha256 && existsSync(modelPath);
  const indexUpToDate = !indexUrl || (indexPath && existsSync(indexPath) && current.indexSha256 === chosen.sha256);
  if (modelUpToDate && indexUpToDate) {
    return { ok: true, skipped: true, name: pack.name, modelPath, indexPath, indexId: chosen ? chosen.id : '', variants };
  }
  mkdirSync(dir, { recursive: true });
  const totalBytes = (model.size || 0) + (chosen && indexUrl ? chosen.size || 0 : 0);
  let downloaded = 0;
  try {
    if (!modelUpToDate) {
      setPackProgress(progressKey, { phase: '模型', phaseKey: 'model', done: 0, total: totalBytes });
      const modelBytes = await downloadStream(modelUrl, model.sha256, model.size, '模型', (d) => {
        downloaded = d;
        setPackProgress(progressKey, { phase: '模型', phaseKey: 'model', done: downloaded });
      }, proxy);
      writeFileSync(modelPath, modelBytes);
      downloaded = model.size || downloaded;
    }
    if (indexUrl && !indexUpToDate) {
      setPackProgress(progressKey, { phase: '索引', phaseKey: 'index', done: downloaded });
      const indexBytes = await downloadStream(indexUrl, chosen.sha256, chosen.size, '索引', (d) => {
        setPackProgress(progressKey, { phase: '索引', phaseKey: 'index', done: downloaded + d });
      }, proxy);
      writeFileSync(indexPath, indexBytes);
    }
  } catch (e) {
    finishPackProgress(progressKey);
    // remove partial install so a retry starts clean
    try {
      rmSync(modelPath, { force: true });
      rmSync(indexPath, { force: true });
    } catch (e2) { /* best-effort cleanup */ }
    throw e;
  }
  finishPackProgress(progressKey);
  installed[packId] = {
    id: packId,
    name: pack.name || packId,
    version: pack.version || '1.0.0',
    license: pack.license || 'unknown',
    modelPath,
    indexPath,
    modelSha256: model.sha256 || '',
    indexSha256: chosen && chosen.sha256 ? String(chosen.sha256).toLowerCase() : '',
    indexId: chosen ? chosen.id : '',
    installedAt: Date.now()
  };
  saveInstalledPacks(installed);
  const size = (model.size || 0) + (chosen ? chosen.size || 0 : 0);
  return {
    ok: true, skipped: false, name: pack.name, modelPath, indexPath,
    indexId: chosen ? chosen.id : '', variants, size
  };
}
