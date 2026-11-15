// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { recordHostError } from './diagnose.js';
import { synthesize } from './edge.js';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';


// Return a short, user-owned-path-aware "how to start the local RVC service"
// hint. We intentionally avoid hardcoding any machine-specific folder name:
// every user replaces <你的...> with their own path. Both Windows and
// macOS/Linux are shown so it is clear the feature is cross-platform.
export function rvcStartupHint() {
  return [
    '便携运行时（免装 RVC WebUI）：',
    '  Windows：解压后双击「启动服务.bat」',
    '  macOS/Linux：解压后在终端运行 <你解压的目录>/start-rvc-server.sh',
    '已有 RVC WebUI：',
    '  Windows（PowerShell）：',
    '    <你的RVC目录>\\runtime\\python.exe <你的RVC目录>\\rvc-server.py --port 4892',
    '  macOS/Linux（终端）：',
    '    <你的RVC目录>/runtime/bin/python <你的RVC目录>/rvc-server.py --port 4892',
    '详细步骤见《RVC 指南》→「启动本地 RVC 服务」。'
  ].join('\n');
}

export function hashText(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0).toString(36);
}


// ---------------------------------------------------------------------------
// RVC provider: Edge TTS base audio -> local RVC inference server -> voice.
// The RVC server (rvc-server.py) exposes:
//   GET /health   POST /load {model,index}   POST /convert {audio_base64, params}
// ---------------------------------------------------------------------------

export const RVC_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:4892',
  model: '',
  index: '',
  baseVoice: 'zh-CN-YunyangNeural',
  baseRate: 'default',
  basePitch: 'default',
  baseVolume: 'default',
  spkId: 0,
  f0File: '',
  f0Method: 'rmvpe',
  indexRate: 0.75,
  f0UpKey: 0,
  resampleSr: 40000,
  rmsMixRate: 0.25,
  protect: 0.33,
  filterRadius: 3
};

export let rvcLoadedKey = '';

   // model|index fingerprint of the server-side loaded voice

export function rvcConfig(custom) {
  const c = custom || {};
  return {
    baseUrl: String(c.baseUrl || RVC_DEFAULTS.baseUrl).replace(/\/+$/, ''),
    model: String(c.model || '').trim(),
    index: String(c.index || '').trim(),
    baseVoice: String(c.baseVoice || RVC_DEFAULTS.baseVoice),
    baseRate: String(c.baseRate || RVC_DEFAULTS.baseRate),
    basePitch: String(c.basePitch || RVC_DEFAULTS.basePitch),
    baseVolume: String(c.baseVolume || RVC_DEFAULTS.baseVolume),
    spkId: Number(c.spkId ?? RVC_DEFAULTS.spkId),
    f0File: String(c.f0File || '').trim(),
    f0Method: String(c.f0Method || RVC_DEFAULTS.f0Method),
    indexRate: Number(c.indexRate ?? RVC_DEFAULTS.indexRate),
    f0UpKey: Number(c.f0UpKey ?? RVC_DEFAULTS.f0UpKey),
    resampleSr: Number(c.resampleSr ?? RVC_DEFAULTS.resampleSr),
    rmsMixRate: Number(c.rmsMixRate ?? RVC_DEFAULTS.rmsMixRate),
    protect: Number(c.protect ?? RVC_DEFAULTS.protect),
    filterRadius: Number(c.filterRadius ?? RVC_DEFAULTS.filterRadius)
  };
}

export function rvcFingerprint(cfg) {
  return [
    cfg.model, cfg.index,
    cfg.baseVoice, cfg.baseRate, cfg.basePitch, cfg.baseVolume,
    cfg.spkId, cfg.f0File, cfg.f0Method, cfg.indexRate, cfg.f0UpKey,
    cfg.resampleSr, cfg.rmsMixRate, cfg.protect, cfg.filterRadius
  ].join('|');
}

export async function rvcJson(baseUrl, route, payload, timeoutMs) {
  let res;
  try {
    res = await fetch(baseUrl + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    throw hostErr(`无法连接本地 RVC 推理服务（${baseUrl}）：${String((e && e.message) || e)}`, "host.rvcUnreachable", { baseUrl });
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-json body */ }
  if (!res.ok) {
    throw hostErr(`RVC ${route} 失败（HTTP ${res.status}）：${(data && data.message) || res.statusText}`, "host.rvcHttpFail", { route, status: res.status });
  }
  return data;
}

export async function ensureRvcLoaded(cfg) {
  const key = cfg.model + '|' + cfg.index;
  if (key === rvcLoadedKey) return;
  await rvcJson(cfg.baseUrl, '/load', { model: cfg.model, index: cfg.index }, 180000);
  rvcLoadedKey = key;
}

export async function rvcConvertBytes(cfg, audioBytes) {
  const data = await rvcJson(cfg.baseUrl, '/convert', {
    audio_base64: audioBytes.toString('base64'),
    params: {
      spk_id: cfg.spkId,
      f0_file: cfg.f0File || null,
      f0_method: cfg.f0Method,
      index_rate: cfg.indexRate,
      f0_up_key: cfg.f0UpKey,
      resample_sr: cfg.resampleSr,
      rms_mix_rate: cfg.rmsMixRate,
      protect: cfg.protect,
      filter_radius: cfg.filterRadius
    }
  }, 180000);
  if (!data || !data.audio_base64) throw hostErr('RVC /convert 返回异常', 'host.rvcConvertNoAudio');
  return Buffer.from(data.audio_base64, 'base64');
}


/** RVC chain: Edge TTS base audio of the message text -> local RVC conversion -> wav file path. */
export async function synthesizeRvc(text, voice, custom) {
  const cfg = rvcConfig(custom);
  if (!cfg.model) throw hostErr('未配置 RVC 模型路径（设置 → 插件 → 语音 → RVC 配置）', 'host.noModelConfigured');
  const t0 = Date.now();
  let stage = 'base';
  const mark = {} as Record<string, any>;
  try {
    const baseVoice = cfg.baseVoice || voice;
    const mp3Path = await synthesize(text, baseVoice, {
      rate: cfg.baseRate,
      pitch: cfg.basePitch,
      volume: cfg.baseVolume
    });
    mark.base = Date.now() - t0;
    const audioBytes = readFileSync(mp3Path);
    stage = 'load';
    const tLoad = Date.now();
    await ensureRvcLoaded(cfg);
    mark.load = Date.now() - tLoad;
    stage = 'convert';
    const tConv = Date.now();
    let wavBytes;
    try {
      wavBytes = await rvcConvertBytes(cfg, audioBytes);
    } catch (e) {
      // one retry with a fresh /load (the server may have unloaded the model)
      rvcLoadedKey = '';
      await ensureRvcLoaded(cfg);
      wavBytes = await rvcConvertBytes(cfg, audioBytes);
    }
    mark.convert = Date.now() - tConv;
    const wavPath = path.join(os.tmpdir(), `dsh-tts-rvc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`);
    writeFileSync(wavPath, wavBytes);
    return wavPath;
  } catch (e) {
    // Stage breakdown for triage ("stuck in base / load / convert?").
    // The original error is rethrown unchanged for the user-facing path.
    recordHostError({
      provider: 'rvc', voice,
      textLen: String(text || '').length,
      stage: 'rvc-stages', kind: 'info',
      error: 'failedAt=' + stage +
        ' baseMs=' + (mark.base === undefined ? -1 : mark.base) +
        ' loadMs=' + (mark.load === undefined ? -1 : mark.load) +
        ' convertMs=' + (mark.convert === undefined ? -1 : mark.convert) +
        ' totalMs=' + (Date.now() - t0)
    });
    throw e;
  }
}

registerProvider('rvc', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizeRvc(text, voice, custom);
  }
});

