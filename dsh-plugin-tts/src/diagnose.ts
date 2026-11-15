// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { CAL_DIR } from './paths.js';

// ---------------------------------------------------------------------------
// Recent-error ring buffer for the one-click diagnostic log.
// In-memory, capped at 20 entries. Only metadata is kept: timestamps,
// provider/voice, text length, stage, latency and trimmed error text.
// NEVER the message text itself, and NEVER API keys.
// ---------------------------------------------------------------------------
export const recentErrors = [];

// Ring capacity: 20 used to evict real evidence under test traffic (smoke
// runs share this file), so chunk-triage entries went missing from exports.
export const RECENT_CAP = 30;

// Persisted alongside settings.json so the failure history
// survives dsh restarts (a fresh update erases in-memory history otherwise).
// Same schema as the in-memory entries; no message text, no keys.
export const RECENT_FILE = path.join(CAL_DIR, 'diag-recent.json');

// Error kind for triage (kept in sync with the client-side copy in
// lib/client.js classifyDiagError — same codes, same order).
export function classifyHostError(msg) {
  const s = String(msg || '');
  if (/1007|unsupported voice/i.test(s)) return 'voice';
  if (/403|401|Sec-MS-GEC/i.test(s)) return 'auth';
  if (
    /未配置|not configured|unconfigured|NoKey|NoModel|no key|no model|缺少/i.test(
      s,
    )
  )
    return 'config';
  if (/无法连接|unreachable|ECONNREFUSED|fetch failed/i.test(s))
    return 'service';
  if (/timeout|超时/i.test(s)) return 'timeout';
  if (
    /1006|websocket|closed early|closed code|reset|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(
      s,
    )
  )
    return 'network';
  if (/首段合成|chunk/i.test(s)) return 'chunk';
  if (/spawn|worker/i.test(s)) return 'spawn';
  return 'unknown';
}

export function recordHostError(entry) {
  try {
    const e = Object.assign({ at: Date.now() }, entry);
    if (!e.kind) e.kind = classifyHostError(e.error);
    recentErrors.push(e);
    while (recentErrors.length > RECENT_CAP) recentErrors.shift();
    saveRecentErrors();
  } catch (err) {
    /* logging must never break synthesis */
  }
}

export function saveRecentErrors() {
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(
      RECENT_FILE,
      JSON.stringify(recentErrors.slice(-RECENT_CAP)),
    );
  } catch (e) {
    /* best-effort */
  }
}

export function loadRecentErrors() {
  try {
    if (!existsSync(RECENT_FILE)) return;
    const data = JSON.parse(readFileSync(RECENT_FILE, 'utf8'));
    if (Array.isArray(data)) {
      for (const e of data.slice(-RECENT_CAP)) {
        if (e && typeof e === 'object') recentErrors.push(e);
      }
    }
  } catch (e) {
    /* start empty */
  }
}

// Plugin build identity for the exported log (best-effort; never throws).
export let PLUGIN_META = {
  name: '@plutocrown/dsh-plugin-tts',
  version: 'unknown',
};

// Edge worker build meta surfaced in /diagnose so a pasted log identifies the
// retry/timeout behaviour the user ran with. KEEP IN SYNC with WORKER_SRC
// (single-attempt timeout) and synthesize() (spawn kill timeout).
export const WORKER_META = {
  chromium: '143.0.3650.75',
  singleTimeoutMs: 20000,
  spawnTimeoutMs: 45000,
  retry: 'transient-once-800ms-backoff',
};

// Host chunk-pipeline build tag, surfaced in /diagnose next to worker meta.
// Bump on every Host-side playback fix: package.json versions only move on
// releases, so without this two different Host builds are indistinguishable
// in an exported log (exactly what stalled the 1/3/2 swap triage).
export const HOST_BUILD = '2026-10-11.01-remove-dead-runtime-inject';

loadRecentErrors();

try {
  const pkg = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  if (pkg && pkg.version)
    PLUGIN_META = {
      name: pkg.name || PLUGIN_META.name,
      version: String(pkg.version),
    };
} catch (e) {
  /* keep fallback */
}
