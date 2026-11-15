// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { hostErr } from './http.js';
import { registerProvider } from './providers.js';

// Local Piper backend (M1+, optional). Needs a Piper binary + a .onnx model to be
// configured by the user; the /speak "short" path dispatches here through the same
// provider abstraction. Without a configured binary/model it fails with a clear,
// localized "not configured" error instead of crashing.
export function piperConfig(custom) {
  const c = custom || {};
  return {
    binary: String(c.piperBinary || '').trim(),
    model: String(c.piperModel || '').trim(),
    voice: String(c.piperVoice || 'en_US-lessac-medium'),
  };
}

export async function synthesizePiper(text, voice, prosody, custom) {
  const cfg = piperConfig(custom);
  if (!cfg.binary || !cfg.model) {
    throw hostErr(
      '未配置本地 Piper（音色提供者 local-piper）：请在设置中填写 Piper 可执行文件与 .onnx 模型路径',
      'host.piperUnconfigured',
    );
  }
  const wavPath = path.join(
    os.tmpdir(),
    `dsh-tts-piper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );
  await new Promise((resolve, reject) => {
    const p = spawn(
      cfg.binary,
      ['--model', cfg.model, '--output_file', wavPath],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
      },
    );
    let stderr = '';
    p.stderr.on('data', (d) => {
      stderr += String(d);
    });
    p.stdin.on('error', () => {});
    p.on('error', (err) =>
      reject(hostErr(`Piper 启动失败：${err.message}`, 'host.piperSpawnFail')),
    );
    p.on('close', (code) => {
      if (code === 0) resolve();
      else
        reject(
          hostErr(
            `Piper 转换失败（exit ${code}）：${stderr.slice(0, 300) || '未知错误'}`,
            'host.piperFail',
          ),
        );
    });
    try {
      p.stdin.end(String(text || ''));
    } catch (e) {
      reject(hostErr('Piper stdin 失败', 'host.piperFail'));
    }
  });
  return wavPath;
}

registerProvider('local-piper', {
  synthesizeShort(text, voice, prosody, custom) {
    return synthesizePiper(text, voice, prosody, custom);
  },
});
