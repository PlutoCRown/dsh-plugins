// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import os from 'node:os';
import { writeFileSync } from 'node:fs';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';

// ---------------------------------------------------------------------------
// Local Index-TTS2 provider (e.g. a local `index-tts2-nvidia` bundle).
// Talks to the bundle's FastAPI service (default http://127.0.0.1:7880):
//   GET  /health  GET /api/v1/voices  POST /api/v1/tts/tasks {text,...} -> wav
// Single-call synthesis: timbre comes from the reference audio (prompt_audio),
// so no Edge TTS base voice is needed.
// ---------------------------------------------------------------------------

export const INDEX_TTS2_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:7880',
  voice: '',
  cleanText: true,
  emoControlMethod: 0,
  emoRefPath: '',
  emoWeight: 0.65,
  emoText: '',
  emoRandom: false,
  maxTextTokensPerSegment: 120,
  doSample: true,
  topP: 0.8,
  topK: 30,
  temperature: 0.8,
  lengthPenalty: 0.0,
  numBeams: 3,
  repetitionPenalty: 10.0,
  maxMelTokens: 1500,
};

export function indexStartupHint() {
  return [
    '先双击本地包里的「启动api服务.bat」（保持窗口运行，默认端口 7880）；',
    '然后在本页下方点「刷新音色」确认能连上，再选参考音色试听。',
  ].join('\n');
}

export function indexTts2Config(custom, fallbackVoice) {
  const c = custom || {};
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  return {
    baseUrl: String(c.baseUrl || INDEX_TTS2_DEFAULTS.baseUrl).replace(
      /\/+$/,
      '',
    ),
    voice: String(c.voice || fallbackVoice || '').trim(),
    cleanText: c.cleanText === undefined ? true : !!c.cleanText,
    emoControlMethod: [0, 1, 2, 3].includes(num(c.emoControlMethod, 0))
      ? num(c.emoControlMethod, 0)
      : 0,
    emoRefPath: String(c.emoRefPath || ''),
    emoWeight: num(c.emoWeight, INDEX_TTS2_DEFAULTS.emoWeight),
    emoText: String(c.emoText || ''),
    emoRandom: !!c.emoRandom,
    maxTextTokensPerSegment: Math.max(
      20,
      Math.min(500, Math.round(num(c.maxTextTokensPerSegment, 120))),
    ),
    doSample: c.doSample === undefined ? true : !!c.doSample,
    topP: num(c.topP, 0.8),
    topK: Math.max(0, Math.round(num(c.topK, 30))),
    temperature: num(c.temperature, 0.8),
    lengthPenalty: num(c.lengthPenalty, 0.0),
    numBeams: Math.max(1, Math.round(num(c.numBeams, 3))),
    repetitionPenalty: num(c.repetitionPenalty, 10.0),
    maxMelTokens: Math.max(100, Math.round(num(c.maxMelTokens, 1500))),
  };
}

export async function indexTts2Post(cfg, route, payload, timeoutMs) {
  let res;
  try {
    res = await fetch(cfg.baseUrl + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw hostErr(
      `无法连接本地 Index-TTS2 服务（${cfg.baseUrl}）：${String((e && e.message) || e)}\n${indexStartupHint()}`,
      'host.indexUnreachable',
      { baseUrl: cfg.baseUrl },
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = '';
    try {
      const data = JSON.parse(text);
      detail = String(data.detail || data.message || text).slice(0, 300);
    } catch (e) {
      detail = String(text).slice(0, 300) || res.statusText;
    }
    throw hostErr(
      `Index-TTS2 ${route} 失败（HTTP ${res.status}）：${detail}`,
      'host.indexHttpFail',
      { route, status: res.status },
    );
  }
  return res;
}

/** Index-TTS2 chain: text -> local FastAPI service -> wav file path. */
export async function synthesizeIndexTts2(text, voice, custom) {
  const cfg = indexTts2Config(custom, voice);
  const payload = {
    text: String(text || ''),
    prompt_audio: cfg.voice,
    clean_text: cfg.cleanText,
    emo_control_method: cfg.emoControlMethod,
    emo_ref_path: cfg.emoRefPath || null,
    emo_weight: cfg.emoWeight,
    emo_text: cfg.emoText || null,
    emo_random: cfg.emoRandom,
    max_text_tokens_per_segment: cfg.maxTextTokensPerSegment,
    do_sample: cfg.doSample,
    top_p: cfg.topP,
    top_k: cfg.topK,
    temperature: cfg.temperature,
    length_penalty: cfg.lengthPenalty,
    num_beams: cfg.numBeams,
    repetition_penalty: cfg.repetitionPenalty,
    max_mel_tokens: cfg.maxMelTokens,
  };
  const res = await indexTts2Post(cfg, '/api/v1/tts/tasks', payload, 300000);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000)
    throw hostErr(
      'Index-TTS2 返回的音频过小（可能合成失败）',
      'host.indexNoAudio',
    );
  const wavPath = path.join(
    os.tmpdir(),
    `dsh-tts-index-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );
  writeFileSync(wavPath, buf);
  return wavPath;
}

registerProvider('index-tts2', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizeIndexTts2(text, voice, custom);
  },
});
