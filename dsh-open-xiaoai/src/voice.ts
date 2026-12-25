import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { writePrivate } from './store.js';

export const speechText = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\p{Cc}]+$/u);
export const clipId = z.string().regex(/^[0-9a-f]{24}$/);
const clipSchema = z.object({
  id: clipId,
  text: speechText,
  createdAt: z.iso.datetime(),
});
type Clip = z.infer<typeof clipSchema>;
const maxBytes = 24_000 * 2 * 120 + 44;

// Breeze writes canonical PCM WAV with Python's wave module. Never send the RIFF header to aplay.
export function pcm(wav: Buffer): Buffer {
  if (
    wav.length <= 44 ||
    wav.length > maxBytes ||
    wav.length % 2 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.readUInt32LE(4) !== wav.length - 8 ||
    wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== 24000 ||
    wav.readUInt32LE(28) !== 48000 ||
    wav.readUInt16LE(32) !== 2 ||
    wav.readUInt16LE(34) !== 16 ||
    wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(40) !== wav.length - 44
  )
    throw new Error('Breeze 需要返回不超过 120 秒的 24 kHz 单声道 PCM16 WAV。');
  return wav.subarray(44);
}

export async function synthesize(
  text: string,
  signal: AbortSignal,
  endpoint = 'http://127.0.0.1:7891',
): Promise<Buffer> {
  const response = await fetch(new URL('/v1/audio/speech', endpoint), {
    method: 'POST',
    redirect: 'error',
    proxy: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: text,
      response_format: 'wav',
      stream: false,
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]),
  }).catch(() => {
    signal.throwIfAborted();
    throw new Error('无法连接本机 Breeze，请检查服务状态。');
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`Breeze 合成失败（HTTP ${response.status}）。`);
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new Error('语音过长，请缩短内容。');
    chunks.push(chunk);
  }
  const wav = Buffer.concat(chunks);
  return wav;
}

export class VoiceLibrary {
  private readonly directory: string;
  constructor(
    root: string,
    sessionId: string,
    private generate = synthesize,
  ) {
    this.directory = join(
      root,
      'voices',
      createHash('sha256').update(sessionId).digest('hex'),
    );
  }
  private async metadata(id: string): Promise<Clip> {
    const data = await readFile(join(this.directory, id, 'clip.json'), 'utf8');
    const clip = clipSchema.parse(JSON.parse(data));
    if (clip.id !== id) throw new Error('预制语音记录不匹配。');
    return clip;
  }
  async save(text: string, signal: AbortSignal) {
    const id = createHash('sha256').update(text).digest('hex').slice(0, 24);
    const existing = await this.metadata(id).catch((error) => {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ))
        throw error;
    });
    if (existing) return { ...existing, reused: true };
    const wav = await this.generate(text, signal);
    signal.throwIfAborted();
    pcm(wav);
    const clip = { id, text, createdAt: new Date().toISOString() };
    const stage = join(this.directory, '.' + randomUUID());
    await mkdir(stage, { recursive: true, mode: 0o700 });
    try {
      await writeFile(join(stage, 'clip.wav'), wav, {
        mode: 0o600,
        flag: 'wx',
      });
      await writePrivate(join(stage, 'clip.json'), clip);
      signal.throwIfAborted();
      await rename(stage, join(this.directory, id));
      return { ...clip, reused: false };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  async list(query: string, offset: number, signal: AbortSignal) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const result: Clip[] = [];
    for (const entry of await readdir(this.directory, {
      withFileTypes: true,
    })) {
      signal.throwIfAborted();
      if (!entry.isDirectory() || !clipId.safeParse(entry.name).success)
        continue;
      const clip = await this.metadata(entry.name);
      if (!query || clip.text.includes(query) || clip.id === query)
        result.push(clip);
    }
    result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { total: result.length, items: result.slice(offset, offset + 20) };
  }
  async audio(id: string) {
    const { text } = await this.metadata(id);
    return {
      text,
      samples: pcm(await readFile(join(this.directory, id, 'clip.wav'))),
    };
  }
  async remove(id: string) {
    await this.metadata(id);
    const trash = join(this.directory, '.' + randomUUID());
    await rename(join(this.directory, id), trash);
    await rm(trash, { recursive: true });
    return { deleted: id };
  }
}
