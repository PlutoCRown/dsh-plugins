// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import os from 'node:os';
import { writeFileSync } from 'node:fs';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';

// ---------------------------------------------------------------------------
// Local CosyVoice2 provider (e.g. an aigcpanel CosyVoice-2.0-0.5B bundle).
// Talks to cosy-server.py (default http://127.0.0.1:7890):
//   GET  /health  GET /voices  POST /load {prompt}  POST /upload {…}
//   POST /tts {text, prompt?, speed?, seed?} -> { audio_base64, sample_rate }
// Single-call synthesis: timbre comes from the prompt audio (zero-shot), so
// no Edge TTS base voice is needed. Same shape as the index-tts2 provider.
// ---------------------------------------------------------------------------

export const COSY_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:7890',
  voice: '',
  promptText: '',
  speed: 1.0,
  seed: 0,
};

export function cosyStartupHint() {
  return [
    '先双击本地包里的「启动cosy服务.bat」（保持窗口运行，默认端口 7890）；',
    '然后在本页下方点「刷新音色」确认能连上，再选提示音频试听。',
  ].join('\n');
}

export function cosyConfig(custom, fallbackVoice) {
  const c = custom || {};
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  return {
    baseUrl: String(c.baseUrl || COSY_DEFAULTS.baseUrl).replace(/\/+$/, ''),
    voice: String(c.voice || fallbackVoice || '').trim(),
    // prompt_text: the transcript of the prompt audio, in order. Multilingual
    // prompts must include the FULL transcript, otherwise the model re-reads
    // the missing part before the new text.
    promptText: String(c.promptText || '').slice(0, 2000),
    speed: Math.min(2, Math.max(0.5, num(c.speed, 1.0))),
    seed: Math.max(0, Math.round(num(c.seed, 0))),
  };
}

export async function cosyPost(cfg, route, payload, timeoutMs) {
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
      `无法连接本地 CosyVoice 服务（${cfg.baseUrl}）：${String((e && e.message) || e)}\n${cosyStartupHint()}`,
      'host.cosyUnreachable',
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
      `CosyVoice ${route} 失败（HTTP ${res.status}）：${detail}`,
      'host.cosyHttpFail',
      {
        route,
        status: res.status,
      },
    );
  }
  return res;
}

/** CosyVoice chain: text -> local cosy-server.py -> wav file path. */
export async function synthesizeCosy(text, voice, custom) {
  const cfg = cosyConfig(custom, voice);
  const res = await cosyPost(
    cfg,
    '/tts',
    {
      text: String(text || ''),
      prompt: cfg.voice || undefined,
      prompt_text: cfg.promptText || undefined,
      speed: cfg.speed,
      seed: cfg.seed,
    },
    300000,
  );
  const data = await res.json().catch(() => null);
  const b64 = data && data.audio_base64;
  if (!b64)
    throw hostErr('CosyVoice 返回异常（无音频内容）', 'host.cosyNoAudio');
  const buf = Buffer.from(String(b64), 'base64');
  if (buf.length < 1000)
    throw hostErr(
      'CosyVoice 返回的音频过小（可能合成失败）',
      'host.cosyNoAudio',
    );
  const wavPath = path.join(
    os.tmpdir(),
    `dsh-tts-cosy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );
  writeFileSync(wavPath, buf);
  return wavPath;
}

registerProvider('cosyvoice', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizeCosy(text, voice, custom);
  },
});
