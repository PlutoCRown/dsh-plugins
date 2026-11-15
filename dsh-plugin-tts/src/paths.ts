// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import os from 'node:os';
import path from 'node:path';

/** Service files live under the ordinary DSH home so they survive browser clears. */
export function ttsHomeDir(): string {
  const override = process.env.DSH_TTS_HOME;
  if (typeof override === 'string' && override.trim() !== '') return override.trim();
  return path.join(os.homedir(), '.dsh', 'tts-rvc');
}

export const CAL_DIR = ttsHomeDir();
