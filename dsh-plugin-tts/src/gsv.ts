// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import os from 'node:os';
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';
import { CAL_DIR, SETTINGS_FILE } from './store.js';

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Local GPT-SoVITS provider (api_v2.py, default http://127.0.0.1:9880).
//
// Speaks the engine's NATIVE /tts protocol — no protocol gateway in
// between. The Gradio WebUI exposes no HTTP API, so users start api_v2.py
// from the bundle and point "Service URL" at it. ref_audio_path is a path on
// the machine running api_v2.py, so it is forwarded verbatim (no upload, no
// base64) — same shape as the Index-TTS2 / CosyVoice local providers.
//
// Payload: text / text_lang / ref_audio_path / prompt_text / prompt_lang /
// media_type / speed_factor / text_split_method plus the standard sampling
// knobs. The host already chunks long reads into ~15s packets, so the default
// split method is chosen per packet (one sentence -> cut0, several -> cut1,
// >120 chars -> cut5) instead of a hard cut5 that re-splits each packet and
// clips the sentence tail. Engine-private knobs ride in `extraBody` and are
// flattened into the payload, exactly like the other local providers.
// ---------------------------------------------------------------------------

export const GSV_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:9880',
  refAudio: '',
  promptText: '',
  promptLang: 'zh',
  textLang: 'auto',
  mediaType: 'wav',
  speed: 1.0,
  splitMethod: 'auto',
  extraBody: '',
};

export const GSV_TIMEOUT_MS = 300000;

export const GSV_MEDIA_TYPES = ['wav', 'ogg', 'aac'];

export const GSV_LANGS = ['auto', 'zh', 'en', 'ja', 'ko', 'yue'];

export const GSV_SPLIT_METHODS = [
  'auto',
  'cut0',
  'cut1',
  'cut2',
  'cut3',
  'cut4',
  'cut5',
];

// api_v2.py only accepts wav / ogg / aac here; "mp3" returns HTTP 400 on the
// V4 bundles. Do not widen this list without a real upstream check.
export const GSV_SAMPLING = {
  top_k: 15,
  top_p: 1.0,
  temperature: 1.0,
  batch_size: 1,
  seed: 42,
  parallel_infer: true,
  repetition_penalty: 1.35,
};

export function gsvStartupHint() {
  return [
    '在 GPT-SoVITS 整合包目录启动 api_v2.py（保持窗口运行，默认端口 9880）；',
    'Gradio WebUI 不提供 HTTP 接口，必须用同目录的 api_v2.py；',
    '「参考音频」填那台机器上的绝对路径，并填好对应的「参考文本」。',
  ].join('\n');
}

/** Trim a base URL and append /tts (a full /tts URL is also accepted). */
export function gsvTtsUrl(baseUrl) {
  const u = String(baseUrl || GSV_DEFAULTS.baseUrl)
    .trim()
    .replace(/\/+$/, '');
  return /\/tts$/i.test(u) ? u : u + '/tts';
}

export function gsvConfig(custom) {
  const c = custom || {};
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  const pick = (v, list, d) => {
    const s = String(v || '').toLowerCase();
    return list.indexOf(s) >= 0 ? s : d;
  };
  return {
    baseUrl: String(c.baseUrl || GSV_DEFAULTS.baseUrl)
      .trim()
      .replace(/\/+$/, ''),
    refAudio: String(c.refAudio || '').trim(),
    promptText: String(c.promptText || '').slice(0, 2000),
    // prompt_lang has no "auto" in api_v2.py; text_lang gained it in V4.
    promptLang: pick(
      c.promptLang,
      GSV_LANGS.filter((x) => x !== 'auto'),
      GSV_DEFAULTS.promptLang,
    ),
    textLang: pick(c.textLang, GSV_LANGS, GSV_DEFAULTS.textLang),
    mediaType: pick(c.mediaType, GSV_MEDIA_TYPES, GSV_DEFAULTS.mediaType),
    speed: Math.min(4, Math.max(0.25, num(c.speed, 1.0))),
    splitMethod: pick(
      c.splitMethod,
      GSV_SPLIT_METHODS,
      GSV_DEFAULTS.splitMethod,
    ),
    extraBody: String(c.extraBody || '').slice(0, 4000),
  };
}

export function parseGsvExtraBody(raw) {
  const s = String(raw || '').trim();
  if (!s) return {};
  let v;
  try {
    v = JSON.parse(s);
  } catch (e) {
    throw hostErr(
      '高级参数不是合法 JSON：' + String((e && e.message) || e).slice(0, 140),
      'host.gsvBadExtra',
    );
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw hostErr(
      '高级参数必须是 JSON 对象，例如 {"top_k": 15}',
      'host.gsvBadExtra',
    );
  }
  return v;
}

export const GSV_SENT_END_RE = /[。！？；…]+|[!?;]+(?=\s|$)|\.(?=\s|$)/g;

/** A packet is already ~15s of speech; re-splitting it into punctuation
 *  fragments is what produces the clipped sentence tails. */
export function pickGsvSplitMethod(text, forced) {
  if (forced && forced !== 'auto') return forced;
  const t = String(text || '');
  if (t.length > 120) return 'cut5';
  const n = (t.match(GSV_SENT_END_RE) || []).length;
  return n <= 1 ? 'cut0' : 'cut1';
}

/** Sniff the container from magic bytes — never trust the requested format. */
export function audioKindFromBytes(buf) {
  if (!buf || buf.length < 4) return '';
  const tag = buf.toString('ascii', 0, 4);
  if (
    buf.length >= 12 &&
    tag === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  )
    return 'wav';
  if (tag === 'OggS') return 'ogg';
  if (tag === 'fLaC') return 'flac';
  if (buf.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    return ((buf[1] >> 1) & 0x03) === 0 ? 'aac' : 'mp3';
  }
  if (tag === 'FORM' && buf.toString('ascii', 8, 12) === 'AIFF') return 'aiff';
  return '';
}

/** True when the body looks like a JSON document (first non-space byte is { or [). */
export function looksLikeJsonBytes(buf) {
  if (!buf || buf.length === 0) return false;
  const limit = Math.min(buf.length, 64);
  for (let i = 0; i < limit; i++) {
    const c = buf[i];
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) continue;
    return c === 0x7b || c === 0x5b;
  }
  return false;
}

/** Effective endpoint: explicit request > Host file > built-in default. */
export function resolveGsvBaseUrl(custom) {
  const explicit = String((custom && custom.baseUrl) || '')
    .trim()
    .replace(/\/+$/, '');
  if (explicit) return explicit;
  const fromFile = String(loadHostGsvSettings().baseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  return fromFile || GSV_DEFAULTS.baseUrl;
}

export async function synthesizeGsv(text, voice, prosody, custom, timeoutMs) {
  const cfg = gsvConfig(custom);
  const baseUrl = resolveGsvBaseUrl(custom);
  const url = gsvTtsUrl(baseUrl);
  if (!cfg.refAudio) {
    throw hostErr(
      '还没有设置「参考音频」：请填 GPT-SoVITS 所在机器上的参考音频绝对路径，并写好「参考文本」。',
      'host.gsvNoRefAudio',
    );
  }
  const extra = parseGsvExtraBody(cfg.extraBody);
  const payload = Object.assign(
    {},
    GSV_SAMPLING,
    {
      text: String(text || ''),
      text_lang: cfg.textLang,
      ref_audio_path: cfg.refAudio,
      prompt_text: cfg.promptText,
      prompt_lang: cfg.promptLang,
      media_type: cfg.mediaType,
      speed_factor: cfg.speed,
      text_split_method: pickGsvSplitMethod(text, cfg.splitMethod),
      streaming_mode: false,
    },
    extra,
  );
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(
        Number(timeoutMs) > 0 ? Number(timeoutMs) : GSV_TIMEOUT_MS,
      ),
    });
  } catch (e) {
    throw hostErr(
      `无法连接本地 GPT-SoVITS 服务（${url}）：${String((e && e.message) || e)}\n${gsvStartupHint()}`,
      'host.gsvUnreachable',
      { baseUrl },
    );
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let detail = String(raw || '').slice(0, 300) || res.statusText;
    try {
      const data = JSON.parse(raw);
      const err = data && (data.detail || data.message || data.error);
      detail = String((err && (err.message || err)) || detail).slice(0, 300);
    } catch (e) {
      /* keep raw text */
    }
    if (res.status === 400 || res.status === 422) {
      throw hostErr(
        `GPT-SoVITS 拒绝请求（HTTP ${res.status}）：${detail}`,
        'host.gsvBadRequest',
        {
          status: res.status,
        },
      );
    }
    throw hostErr(
      `GPT-SoVITS 合成失败（HTTP ${res.status}）：${detail}`,
      'host.gsvHttpFail',
      {
        status: res.status,
      },
    );
  }
  const ctype = String(res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  // 200 + JSON is the most common self-hosted failure mode ("succeeded but
  // nothing plays"). Surface the payload instead of writing a bogus file.
  if (ctype.includes('json') || looksLikeJsonBytes(buf)) {
    let detail = buf.toString('utf8').slice(0, 300);
    try {
      const data = JSON.parse(detail);
      const err = data && (data.detail || data.message || data.error);
      detail = String((err && (err.message || err)) || detail).slice(0, 300);
    } catch (e) {
      /* keep raw */
    }
    throw hostErr(
      'GPT-SoVITS 返回了 JSON 而不是音频：' + detail,
      'host.gsvNoAudio',
    );
  }
  const kind = audioKindFromBytes(buf);
  if (!kind) {
    throw hostErr(
      `GPT-SoVITS 返回的内容不是可识别的音频（${buf.length} 字节，content-type=${ctype || '?'}）`,
      'host.gsvNoAudio',
    );
  }
  if (buf.length < 1000) {
    throw hostErr(
      'GPT-SoVITS 返回的音频过小（可能合成失败）',
      'host.gsvNoAudio',
    );
  }
  const outPath = path.join(
    os.tmpdir(),
    `dsh-tts-gsv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${kind}`,
  );
  writeFileSync(outPath, buf);
  return outPath;
}

// --- host GPT-SoVITS settings (~/.dsh/tts/settings.json) ---------------
// Only the service address is service-class (survives browser-data clears);
// reference audio + synthesis params stay in localStorage as UI prefs.
// Shape: { version: 1, ..., gsv: { baseUrl } }.
export const HOST_GSV_KEYS = ['baseUrl'];

export function loadHostGsvSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    const src =
      data && data.gsv && typeof data.gsv === 'object' ? data.gsv : {};
    const out = {} as Record<string, any>;
    if (typeof src.baseUrl === 'string' && src.baseUrl.trim() !== '') {
      out.baseUrl = src.baseUrl.trim().replace(/\/+$/, '');
    }
    return out;
  } catch (e) {
    return {};
  }
}

export function saveHostGsvSettings(patch) {
  let data = { version: 1 };
  try {
    if (existsSync(SETTINGS_FILE))
      data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || data;
  } catch (e) {
    /* start fresh */
  }
  const prev = data && data.gsv && typeof data.gsv === 'object' ? data.gsv : {};
  const next = { ...prev };
  const src = patch && typeof patch === 'object' ? patch : {};
  for (const k of HOST_GSV_KEYS) {
    if (typeof src[k] === 'string') {
      const v = src[k].trim().replace(/\/+$/, '');
      if (v === '') delete next[k];
      else next[k] = v;
    }
  }
  data.version = 1;
  data.gsv = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch (e) {
    /* best-effort */
  }
  return next;
}

registerProvider('gpt-sovits', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizeGsv(text, voice, prosody, custom);
  },
});
