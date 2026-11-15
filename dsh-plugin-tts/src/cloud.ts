// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { splitText } from './chunking.js';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';
import { CAL_DIR, SETTINGS_FILE, ttsHomeDir } from './store.js';


// ---------------------------------------------------------------------------
// Google Cloud TTS provider (paid, API-Key).
// Reuses the SAME /speak job queue + /dsh-tts-audio/<id> + /rvc-next chain as
// edge/rvc/index: short text -> single URL, long text -> chunked job whose
// sink is cloud synthesis per packet. No new playback chain.
// Key lives in the Host file (~/.dsh/tts-rvc/settings.json, cloud.apiKey) and
// NEVER touches localStorage; the client only sends provider + voice names.
// Quota: local per-month char counting by voice tier (standard 4M,
// wavenet/neural2/chirp3 1M). Official serviceusage/monitoring queries are
// intentionally NOT enabled by default (needs SA JSON; 99% users won't have
// it) — the usage endpoint reports local counts only.
// ---------------------------------------------------------------------------

export const CLOUD_TTS_DEFAULTS = {
  voice: 'cmn-CN-Wavenet-A'
};

export const CLOUD_QUOTA_LIMITS = {
  standard: 4000000,
  wavenet: 1000000,
  neural2: 1000000,
  chirp3: 1000000
};

// Cloud synchronous synthesize hard limit is 5000 UTF-8 bytes; stay under it
// with a safety margin. CJK packets are packed to ~1200 chars max
// (≈3600 bytes), inside the required 800–1200 chars per packet.
export const CLOUD_MAX_BYTES = 4500;

export const CLOUD_PACK_CHARS = 1200;

export const CLOUD_PACK_CHARS_HARD = 1200;

export function cloudTier(voiceName) {
  const v = String(voiceName || '');
  if (/chirp/i.test(v)) return 'chirp3';
  if (/neural2/i.test(v)) return 'neural2';
  if (/wavenet/i.test(v)) return 'wavenet';
  return 'standard';
}

export function cloudLanguage(voiceName) {
  const parts = String(voiceName || '').split('-');
  if (parts.length >= 2 && parts[0] && parts[1]) return parts[0] + '-' + parts[1];
  return 'cmn-CN';
}

export function cloudXmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}


// Every packet is self-closed <speak>…</speak>; tags never span packets.
export function cloudBuildSsml(text) {
  return '<speak>' + cloudXmlEscape(String(text || '')) + '</speak>';
}


// Billing caliber: plain-text length + spaces/newlines + SSML tags, i.e. the
// length of the SSML payload we actually send (code points).
export function cloudBillableChars(ssml) {
  return [...String(ssml || '')].length;
}


/**
 * Pack text into Cloud-safe packets: reuse splitText (sentence split + atomic
 * URL/email/decimal protection + orphan merge) at ~1000 chars, then merge
 * small parts while BOTH caps hold (utf8 bytes <= 4500, chars <= 1200).
 * Guarantees every returned packet is under the 5000-byte hard limit.
 */
export function splitCloudPackets(text, maxBytes) {
  const cap = Number(maxBytes) > 0 ? Math.min(Number(maxBytes), 5000) : CLOUD_MAX_BYTES;
  const base = splitText(String(text || ''), CLOUD_PACK_CHARS);
  const packets = [];
  let cur = '';
  let curBytes = 0;
  const push = () => {
    if (cur) packets.push(cur);
    cur = '';
    curBytes = 0;
  };
  const join2 = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    const gap = /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? ' ' : '';
    return a + gap + b;
  };
  for (const part of base) {
    const b = Buffer.byteLength(part, 'utf8');
    if (b > cap) {
      // Defensive: a single sentence part over the cap (shouldn't happen with
      // the 1000-char split, but never emit an over-limit packet). Hard-split
      // on char boundaries so UTF-8 sequences stay intact.
      push();
      let sub = '';
      let subBytes = 0;
      for (const ch of part) {
        const cb = Buffer.byteLength(ch, 'utf8');
        if (subBytes + cb > cap) {
          packets.push(sub);
          sub = ch;
          subBytes = cb;
        } else {
          sub += ch;
          subBytes += cb;
        }
      }
      cur = sub;
      curBytes = subBytes;
      continue;
    }
    const merged = join2(cur, part);
    const mergedBytes = curBytes + b + (merged.length > cur.length + part.length ? 1 : 0);
    if (!cur || (mergedBytes <= cap && merged.length <= CLOUD_PACK_CHARS_HARD)) {
      cur = merged;
      curBytes = Buffer.byteLength(cur, 'utf8');
    } else {
      push();
      cur = part;
      curBytes = b;
    }
  }
  push();
  return packets.filter((p) => p.length > 0);
}


// --- host Cloud service settings (~/.dsh/tts-rvc/settings.json) -----------
// Shape: { version: 1, rvc: {...}, index: {...}, cloud: { apiKey, projectId } }.
// The API key is service-class (survives browser-data clears) and is NEVER
// echoed back in full by any GET route (only apiKeySet + tail hint).
export const HOST_CLOUD_KEYS = ['apiKey', 'projectId'];

export function loadHostCloudSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    const src = (data && data.cloud && typeof data.cloud === 'object') ? data.cloud : {};
    const out = {} as Record<string, any>;
    if (typeof src.apiKey === 'string' && src.apiKey.trim() !== '') out.apiKey = src.apiKey.trim();
    if (typeof src.projectId === 'string' && src.projectId.trim() !== '') out.projectId = src.projectId.trim().slice(0, 200);
    return out;
  } catch (e) {
    return {};
  }
}

export function saveHostCloudSettings(patch) {
  let data = { version: 1 };
  try {
    if (existsSync(SETTINGS_FILE)) data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || data;
  } catch (e) { /* start fresh */ }
  const prev = (data && data.cloud && typeof data.cloud === 'object') ? data.cloud : {};
  const next = { ...prev };
  const src = (patch && typeof patch === 'object') ? patch : {};
  for (const k of HOST_CLOUD_KEYS) {
    if (src[k] !== undefined) {
      const v = typeof src[k] === 'string' ? src[k].trim() : '';
      if (v === '') delete next[k];
      else next[k] = k === 'projectId' ? v.slice(0, 200) : v;
    }
  }
  data.version = 1;
  data.cloud = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort */ }
  return next;
}


// --- local quota ledger (~/.dsh/tts-rvc/cloud-usage.json) ------------------
// Shape: { version: 1, months: { "YYYY-MM": { standard, wavenet, neural2, chirp3 } } }.
// Month keys rotate automatically (a new month starts at zero); only the last
// 6 months are kept.
// Lazily resolved (CAL_DIR is defined further below; keep module load order safe).
// Honors DSH_TTS_HOME like CAL_DIR so tests can isolate the usage ledger.
export function cloudUsageFile() {
  return path.join(ttsHomeDir(), 'cloud-usage.json');
}

export function cloudMonthKey(d) {
  try {
    return (d || new Date()).toISOString().slice(0, 7);
  } catch (e) {
    return new Date().toISOString().slice(0, 7);
  }
}

export function loadCloudUsage() {
  try {
    if (!existsSync(cloudUsageFile())) return { version: 1, months: {} };
    const data = JSON.parse(readFileSync(cloudUsageFile(), 'utf8'));
    if (!data || typeof data !== 'object' || !data.months || typeof data.months !== 'object') {
      return { version: 1, months: {} };
    }
    return { version: 1, months: data.months };
  } catch (e) {
    return { version: 1, months: {} };
  }
}

export function saveCloudUsage(data) {
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(cloudUsageFile(), JSON.stringify(data, null, 2));
  } catch (e) { /* best-effort */ }
}

export function recordCloudUsage(tier, chars) {
  const t = CLOUD_QUOTA_LIMITS[tier] !== undefined ? tier : 'standard';
  const n = Math.max(0, Math.round(Number(chars) || 0));
  if (!n) return null;
  const data = loadCloudUsage();
  const month = cloudMonthKey();
  if (!data.months[month] || typeof data.months[month] !== 'object') {
    data.months[month] = { standard: 0, wavenet: 0, neural2: 0, chirp3: 0 };
  }
  const entry = data.months[month];
  for (const k of Object.keys(CLOUD_QUOTA_LIMITS)) {
    if (typeof entry[k] !== 'number' || !Number.isFinite(entry[k])) entry[k] = 0;
  }
  entry[t] += n;
  const keys = Object.keys(data.months).sort();
  while (keys.length > 6) delete data.months[keys.shift()];
  saveCloudUsage(data);
  return { month, tier: t, chars: n };
}

export function getCloudUsageSummary() {
  const data = loadCloudUsage();
  const month = cloudMonthKey();
  const used = data.months[month] && typeof data.months[month] === 'object' ? data.months[month] : {};
  const tiers = {} as Record<string, any>;
  for (const k of Object.keys(CLOUD_QUOTA_LIMITS)) {
    const u = typeof used[k] === 'number' && Number.isFinite(used[k]) ? Math.max(0, Math.round(used[k])) : 0;
    const limit = CLOUD_QUOTA_LIMITS[k];
    tiers[k] = { used: u, limit, remaining: Math.max(0, limit - u) };
  }
  return { month, tiers, official: { enabled: false } };
}


// Map client pct prosody ('default' | '+10%' | '-20%') to Cloud audioConfig.
export function cloudProsodyToAudioConfig(prosody) {
  const pct = (v) => {
    if (v === undefined || v === null || v === 'default') return 0;
    const m = String(v).match(/([+-]?\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : 0;
  };
  const p = prosody || {};
  const speakingRate = Math.min(4, Math.max(0.25, 1 + pct(p.rate) / 100));
  const pitch = Math.min(20, Math.max(-20, pct(p.pitch) / 5));
  const volumeGainDb = Math.min(16, Math.max(-96, pct(p.volume) / 5));
  return { audioEncoding: 'MP3', speakingRate, pitch, volumeGainDb };
}


// Retry helper: retry once on network/5xx; 400/401/403 fail fast (retrying a
// rejected packet is pointless and burns quota).
export async function cloudWithRetry(fn, attempts) {
  const n = attempts || 2;
  let lastErr = null;
  for (let i = 0; i < n; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const msg = String((e && e.message) || e);
      if (/HTTP 40[013]|host\.cloud(NoKey|KeyInvalid|BadRequest)/.test(msg)) throw e;
      if (i < n - 1) await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw lastErr;
}


/** One Cloud packet -> MP3 bytes (+ billable chars). Caller retries per packet. */
export async function synthesizeCloudPacket(packetText, voice, prosody, apiKey, timeoutMs) {
  const ssml = cloudBuildSsml(packetText);
  const billable = cloudBillableChars(ssml);
  const body = {
    input: { ssml },
    voice: { languageCode: cloudLanguage(voice), name: voice },
    audioConfig: cloudProsodyToAudioConfig(prosody)
  };
  const url = 'https://texttospeech.googleapis.com/v1/text:synthesize?key=' + encodeURIComponent(apiKey);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs || 60000)
    });
  } catch (e) {
    throw hostErr(`Cloud TTS 请求失败：${String((e && e.message) || e)}`, 'host.cloudHttpFail');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const detail = String(text).slice(0, 200) || res.statusText;
    if (res.status === 400) {
      throw hostErr(`Cloud TTS 拒绝请求（HTTP 400，单包可能超限或 voice 无效）：${detail}`, 'host.cloudBadRequest', { status: res.status });
    }
    if (res.status === 401 || res.status === 403) {
      throw hostErr(`Cloud TTS Key 无效或未启用 Text-to-Speech API（HTTP ${res.status}）：${detail}`, 'host.cloudKeyInvalid', { status: res.status });
    }
    throw hostErr(`Cloud TTS 合成失败（HTTP ${res.status}）：${detail}`, 'host.cloudHttpFail', { status: res.status });
  }
  const data = await res.json().catch(() => null);
  const b64 = data && data.audioContent;
  if (!b64) throw hostErr('Cloud TTS 返回异常（无音频内容）', 'host.cloudNoAudio');
  const buf = Buffer.from(String(b64), 'base64');
  if (buf.length < 100) throw hostErr('Cloud TTS 返回的音频过小（可能合成失败）', 'host.cloudNoAudio');
  return { bytes: buf, billable };
}


/**
 * Cloud chain: text -> Google Cloud TTS -> mp3 file path.
 * Short input (one packet) synthesizes once; longer input concatenates packet
 * MP3s (frame-level concat plays sequentially). The /speak chunked path keeps
 * each job chunk to one packet, so this multi-packet branch is only a safety
 * net for direct calls.
 */
export async function synthesizeCloud(text, voice, prosody, custom) {
  const stored = loadHostCloudSettings();
  const apiKey = String((stored && stored.apiKey) || '').trim();
  if (!apiKey) throw hostErr('未配置 Google Cloud TTS API Key（设置 → 插件 → 语音 → Cloud 配置）', 'host.cloudNoKey');
  const v = String((custom && custom.voice) || voice || CLOUD_TTS_DEFAULTS.voice).trim() || CLOUD_TTS_DEFAULTS.voice;
  const tier = cloudTier(v);
  const packets = splitCloudPackets(text);
  if (packets.length <= 1) {
    const { bytes, billable } = await cloudWithRetry(
      () => synthesizeCloudPacket(packets[0] || String(text || ''), v, prosody, apiKey)
    );
    try { recordCloudUsage(tier, billable); } catch (e) { /* non-fatal */ }
    const outPath = path.join(os.tmpdir(), `dsh-tts-cloud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`);
    writeFileSync(outPath, bytes);
    return outPath;
  }
  const bufs = [];
  for (const pkt of packets) {
    // Per-packet retry only: a failed packet retries itself, never the whole job.
    const { bytes, billable } = await cloudWithRetry(
      () => synthesizeCloudPacket(pkt, v, prosody, apiKey)
    );
    try { recordCloudUsage(tier, billable); } catch (e) { /* non-fatal */ }
    bufs.push(bytes);
  }
  const outPath = path.join(os.tmpdir(), `dsh-tts-cloud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`);
  writeFileSync(outPath, Buffer.concat(bufs));
  return outPath;
}

registerProvider('google-cloud-tts', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizeCloud(text, voice, prosody, custom);
  }
});

