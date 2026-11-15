// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { PROBE_TEXT, chunkTier, estimateSpeechSeconds } from './chunking.js';
import { synthesize } from './edge.js';
import { CAL_DIR, ttsHomeDir } from './paths.js';
import { RVC_DEFAULTS, ensureRvcLoaded, rvcConvertBytes, rvcFingerprint } from './rvc.js';

export { CAL_DIR, ttsHomeDir };

export const FALLBACK_CAL = { ratio: null, chunkSec: 10, prewarm: 3, probeFailed: true, at: 0 };

export const calibCache = new Map();

 // rvcFingerprint -> { ratio, chunkSec, prewarm, at }
export const CAL_TTL_MS = 10 * 60 * 1000;


// --- calibration persistence (~/.dsh/tts-rvc/calibration.json) -------------
// Probe results survive across dsh restarts, so the one-shot ~7s probe is paid
// only once per config+device (7-day validity; re-probes when the GPU changes).
// DSH_TTS_HOME overrides the base dir (tests isolate the settings/usage files).
export const CAL_FILE = path.join(CAL_DIR, 'calibration.json');

export const CAL_FILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export let calFileData = null;

   // parsed file, lazily loaded
export const deviceByUrl = new Map();

 // baseUrl -> { gpu, at } (5-min session cache)

export function loadCalFile() {
  if (calFileData !== null) return calFileData;
  try {
    if (existsSync(CAL_FILE)) calFileData = JSON.parse(readFileSync(CAL_FILE, 'utf8'));
    else calFileData = { version: 1, entries: {} };
  } catch (e) {
    calFileData = { version: 1, entries: {} };
  }
  if (!calFileData.entries || typeof calFileData.entries !== 'object') calFileData.entries = {} as Record<string, any>;
  return calFileData;
}

export function saveCalFile() {
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(CAL_FILE, JSON.stringify(calFileData, null, 2));
  } catch (e) { /* best-effort persistence */ }
}


// --- host RVC service settings (~/.dsh/tts-rvc/settings.json) -------------
// Service-class config (service URL + model/index paths) lives on the Host so
// it survives browser-data clears, incognito and browser switches. UI prefs
// (voice, rate, provider, rawMarkdown, notify, …) stay in localStorage.
// Shape: { version: 1, rvc: { baseUrl, model, index } }. Unknown keys are
// ignored on load; writes merge (never drop) and are best-effort.
export const SETTINGS_FILE = path.join(CAL_DIR, 'settings.json');

export const HOST_RVC_KEYS = ['baseUrl', 'model', 'index'];

export function loadHostRvcSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    const src = (data && data.rvc && typeof data.rvc === 'object') ? data.rvc : {};
    const out = {} as Record<string, any>;
    for (const k of HOST_RVC_KEYS) {
      if (typeof src[k] === 'string' && src[k].trim() !== '') out[k] = src[k];
    }
    if (typeof src.baseUrl === 'string' && src.baseUrl.trim() !== '') {
      out.baseUrl = src.baseUrl.trim().replace(/\/+$/, '');
    }
    return out;
  } catch (e) {
    return {};
  }
}

export function saveHostRvcSettings(patch) {
  let data = { version: 1 };
  try {
    if (existsSync(SETTINGS_FILE)) data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || data;
  } catch (e) { /* start fresh */ }
  const prev = (data && data.rvc && typeof data.rvc === 'object') ? data.rvc : {};
  const next = { ...prev };
  const src = (patch && typeof patch === 'object') ? patch : {};
  for (const k of HOST_RVC_KEYS) {
    if (typeof src[k] === 'string') {
      const v = k === 'baseUrl' ? src[k].trim().replace(/\/+$/, '') : src[k].trim();
      // empty string clears the key (falls back to RVC_DEFAULTS)
      if (v === '') delete next[k];
      else next[k] = v;
    }
  }
  data.version = 1;
  data.rvc = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort: memory still updated for this session */ }
  return next;
}


// --- host CosyVoice service settings (~/.dsh/tts-rvc/settings.json) -------
// Only the service address is service-class (survives browser-data clears);
// voice + synthesis params stay in localStorage as UI prefs.
// Shape: { version: 1, rvc: {...}, index: {...}, cosy: { baseUrl } }.
export const HOST_COSY_KEYS = ['baseUrl'];

export function loadHostCosySettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    const src = (data && data.cosy && typeof data.cosy === 'object') ? data.cosy : {};
    const out = {} as Record<string, any>;
    if (typeof src.baseUrl === 'string' && src.baseUrl.trim() !== '') {
      out.baseUrl = src.baseUrl.trim().replace(/\/+$/, '');
    }
    return out;
  } catch (e) {
    return {};
  }
}

export function saveHostCosySettings(patch) {
  let data = { version: 1 };
  try {
    if (existsSync(SETTINGS_FILE)) data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || data;
  } catch (e) { /* start fresh */ }
  const prev = (data && data.cosy && typeof data.cosy === 'object') ? data.cosy : {};
  const next = { ...prev };
  const src = (patch && typeof patch === 'object') ? patch : {};
  for (const k of HOST_COSY_KEYS) {
    if (typeof src[k] === 'string') {
      const v = src[k].trim().replace(/\/+$/, '');
      if (v === '') delete next[k];
      else next[k] = v;
    }
  }
  data.version = 1;
  data.cosy = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort */ }
  return next;
}


// --- host Index-TTS2 service settings (~/.dsh/tts-rvc/settings.json) -------
// Only the service address is service-class (survives browser-data clears);
// voice + synthesis params stay in localStorage as UI prefs.
// Shape: { version: 1, rvc: {...}, index: { baseUrl } }.
export const HOST_INDEX_KEYS = ['baseUrl'];

export function loadHostIndexSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    const src = (data && data.index && typeof data.index === 'object') ? data.index : {};
    const out = {} as Record<string, any>;
    if (typeof src.baseUrl === 'string' && src.baseUrl.trim() !== '') {
      out.baseUrl = src.baseUrl.trim().replace(/\/+$/, '');
    }
    return out;
  } catch (e) {
    return {};
  }
}

export function saveHostIndexSettings(patch) {
  let data = { version: 1 };
  try {
    if (existsSync(SETTINGS_FILE)) data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || data;
  } catch (e) { /* start fresh */ }
  const prev = (data && data.index && typeof data.index === 'object') ? data.index : {};
  const next = { ...prev };
  const src = (patch && typeof patch === 'object') ? patch : {};
  for (const k of HOST_INDEX_KEYS) {
    if (typeof src[k] === 'string') {
      const v = src[k].trim().replace(/\/+$/, '');
      if (v === '') delete next[k];
      else next[k] = v;
    }
  }
  data.version = 1;
  data.index = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort */ }
  return next;
}


/** GPU name from the RVC server /health, cached 5 min per baseUrl (null = unknown). */
export async function getRvcDevice(cfg) {
  const now = Date.now();
  const hit = deviceByUrl.get(cfg.baseUrl);
  if (hit && now - hit.at < 5 * 60 * 1000) return hit.gpu;
  let gpu = null;
  try {
    const r = await fetch(cfg.baseUrl + '/health', { signal: AbortSignal.timeout(8000) });
    const d = await r.json().catch(() => null);
    gpu = (d && typeof d.gpu_name === 'string' && d.gpu_name) || null;
  } catch (e) { /* offline/old server -> unknown device */ }
  deviceByUrl.set(cfg.baseUrl, { gpu, at: now });
  return gpu;
}


/**
 * Calibrate the local convert speed for a config: in-memory hit first, then the
 * persisted calibration file (skips the probe across restarts), then a live
 * probe. Probe results are persisted with the current GPU name so a device
 * change triggers a re-probe instead of reusing stale numbers.
 */
export async function getCalibration(cfg) {
  const key = rvcFingerprint(cfg);
  const now = Date.now();
  const hit = calibCache.get(key);
  if (hit && (hit.probeFailed ? now - hit.at < 120000 : now - hit.at < CAL_TTL_MS)) return hit;

  // persisted entry -> adopt without probing (unless the device changed)
  const file = loadCalFile();
  const fileHit = file.entries[key];
  if (fileHit && !fileHit.probeFailed && now - fileHit.at < CAL_FILE_TTL_MS) {
    const dev = await getRvcDevice(cfg);
    if (!dev || !fileHit.device || fileHit.device === dev) {
      const cal = {
        ratio: fileHit.ratio, chunkSec: fileHit.chunkSec, prewarm: fileHit.prewarm,
        probeFailed: false, at: fileHit.at, fromDisk: true
      };
      calibCache.set(key, cal);
      return cal;
    }
  }

  // live probe
  const t0 = now;
  let ratio = null;
  try {
    const mp3Path = await synthesize(PROBE_TEXT, cfg.baseVoice || RVC_DEFAULTS.baseVoice, {
      rate: cfg.baseRate, pitch: cfg.basePitch, volume: cfg.baseVolume
    });
    const audioBytes = readFileSync(mp3Path);
    const estSec = estimateSpeechSeconds(PROBE_TEXT) || 1;
    await ensureRvcLoaded(cfg);
    await rvcConvertBytes(cfg, audioBytes);
    ratio = (Date.now() - t0) / 1000 / estSec;
  } catch (e) {
    ratio = null; // probe failure -> conservative defaults
  }
  const cal = ratio === null
    ? { ...FALLBACK_CAL, at: Date.now() }
    : { ratio, ...chunkTier(ratio), probeFailed: false, at: Date.now() };
  if (ratio !== null) {
    // persist only successful probes; keep any older good entry on failure
    cal.device = (await getRvcDevice(cfg)) || undefined;
    file.entries[key] = {
      ratio: cal.ratio, chunkSec: cal.chunkSec, prewarm: cal.prewarm,
      at: cal.at, device: cal.device || null
    };
    const keys = Object.keys(file.entries);
    if (keys.length > 100) {
      keys.sort((a, b) => (file.entries[a].at || 0) - (file.entries[b].at || 0));
      for (const k of keys.slice(0, keys.length - 100)) delete file.entries[k];
    }
    saveCalFile();
  }
  calibCache.set(key, cal);
  if (calibCache.size > 40) {
    const first = calibCache.keys().next().value;
    if (first !== undefined) calibCache.delete(first);
  }
  return cal;
}
