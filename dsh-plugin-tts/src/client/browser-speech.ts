import { z } from 'zod';

const boundedNumber = (minimum: number, maximum: number) =>
  z.number().finite().catch(1).transform((value) => Math.min(maximum, Math.max(minimum, value)));

const browserSettingsSchema = z.object({
  voiceURI: z.string().catch(''),
  lang: z.string().catch(''),
  rate: boundedNumber(0.5, 2),
  pitch: boundedNumber(0, 2),
  volume: boundedNumber(0, 1),
}).catch({ voiceURI: '', lang: '', rate: 1, pitch: 1, volume: 1 });

export type BrowserSpeechSettings = z.infer<typeof browserSettingsSchema>;
export const BROWSER_SPEECH_DEFAULTS = browserSettingsSchema.parse({});

/** Clean browser storage at its boundary; playback consumes these settings directly. */
export function browserSpeechSettings(value: unknown): BrowserSpeechSettings {
  return browserSettingsSchema.parse(value);
}

export interface SpeechEnvironment {
  synthesis: Pick<SpeechSynthesis,
    'getVoices' | 'speak' | 'cancel' | 'pause' | 'resume' | 'paused' |
    'addEventListener' | 'removeEventListener'>;
  Utterance: new (text?: string) => SpeechSynthesisUtterance;
}

export function browserSpeechEnvironment(): SpeechEnvironment | undefined {
  if (typeof globalThis.speechSynthesis === 'undefined' ||
      typeof globalThis.SpeechSynthesisUtterance !== 'function') return;
  return {
    synthesis: globalThis.speechSynthesis,
    Utterance: globalThis.SpeechSynthesisUtterance,
  };
}

export function browserVoices(
  environment = browserSpeechEnvironment(),
): SpeechSynthesisVoice[] {
  try {
    return environment?.synthesis.getVoices() ?? [];
  } catch {
    return [];
  }
}

/** Bound individual utterances while preserving Unicode and natural breaks. */
export function splitBrowserSpeech(text: string, limit = 240): string[] {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Invalid speech chunk limit');
  const characters = Array.from(text);
  const parts: string[] = [];
  for (let offset = 0; offset < characters.length;) {
    let count = Math.min(limit, characters.length - offset);
    if (offset + count < characters.length) {
      for (let index = count - 1; index >= Math.floor(count / 2); index--) {
        if (/[\s。！？.!?；;，,]/u.test(characters[offset + index]!)) {
          count = index + 1;
          break;
        }
      }
    }
    parts.push(characters.slice(offset, offset + count).join(''));
    offset += count;
  }
  return parts;
}

export class BrowserSpeechError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'BrowserSpeechError';
  }
}

interface SpeechCallbacks {
  progress(index: number, total: number): void;
  ended(): void;
  error(error: BrowserSpeechError): void;
}

/** One owned read; cancellation invalidates all queued and delayed callbacks. */
export class BrowserSpeechPlayer {
  private active = false;
  private ready = false;
  private started = false;
  private paused = false;
  private generation = 0;
  private parts: string[] = [];
  private index = 0;
  private utterance?: SpeechSynthesisUtterance;
  private voice?: SpeechSynthesisVoice;
  private settings = { ...BROWSER_SPEECH_DEFAULTS };
  private callbacks?: SpeechCallbacks;
  private cancelVoiceWait?: () => void;

  constructor(
    private readonly environment = browserSpeechEnvironment(),
    private readonly voiceWaitMs = 3000,
  ) {}

  async start(text: string, settings: BrowserSpeechSettings, callbacks: SpeechCallbacks): Promise<void> {
    this.cancel();
    if (!this.environment) throw new BrowserSpeechError('unsupported');
    this.parts = splitBrowserSpeech(text).filter((part) => part.trim());
    if (!this.parts.length) throw new BrowserSpeechError('empty-text');
    this.settings = { ...settings };
    this.callbacks = callbacks;
    this.index = 0;
    this.paused = false;
    this.active = true;
    const generation = this.generation;
    try {
      let voices = browserVoices(this.environment);
      if (this.settings.voiceURI && !voices.length)
        voices = await this.waitForVoices();
      if (!this.active || generation !== this.generation)
        throw new BrowserSpeechError('interrupted');
      this.voice = this.settings.voiceURI
        ? voices.find((voice) => voice.voiceURI === this.settings.voiceURI &&
            (!this.settings.lang || voice.lang === this.settings.lang))
        : undefined;
      if (this.settings.voiceURI && !this.voice)
        throw new BrowserSpeechError('voice-unavailable');
      this.ready = true;
      if (this.environment.synthesis.paused) this.environment.synthesis.resume();
      this.enqueue();
    } catch (error) {
      if (generation === this.generation) this.cancel();
      throw error;
    }
  }

  private waitForVoices(): Promise<SpeechSynthesisVoice[]> {
    const synthesis = this.environment!.synthesis;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        synthesis.removeEventListener('voiceschanged', changed);
        this.cancelVoiceWait = undefined;
      };
      const changed = () => {
        const voices = browserVoices(this.environment);
        if (!voices.length) return;
        cleanup();
        resolve(voices);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new BrowserSpeechError('voice-unavailable'));
      }, this.voiceWaitMs);
      this.cancelVoiceWait = () => {
        cleanup();
        reject(new BrowserSpeechError('interrupted'));
      };
      synthesis.addEventListener('voiceschanged', changed);
      changed();
    });
  }

  private detach(): void {
    if (!this.utterance) return;
    this.utterance.onstart = null;
    this.utterance.onend = null;
    this.utterance.onerror = null;
    this.utterance = undefined;
  }

  private enqueue(): void {
    if (!this.active || !this.ready) return;
    if (this.index >= this.parts.length) {
      this.active = false;
      this.started = false;
      const callbacks = this.callbacks;
      this.callbacks = undefined;
      callbacks?.ended();
      return;
    }
    if (this.paused) return;
    const generation = this.generation;
    const utterance = new this.environment!.Utterance(this.parts[this.index]);
    this.utterance = utterance;
    utterance.voice = this.voice ?? null;
    utterance.lang = this.voice?.lang ?? this.settings.lang;
    utterance.rate = this.settings.rate;
    utterance.pitch = this.settings.pitch;
    utterance.volume = this.settings.volume;
    const owned = () => this.active && generation === this.generation && this.utterance === utterance;
    utterance.onstart = () => {
      if (owned()) this.callbacks?.progress(this.index + 1, this.parts.length);
    };
    utterance.onend = () => {
      if (!owned()) return;
      this.detach();
      this.index++;
      try { this.enqueue(); } catch { this.failed(new BrowserSpeechError('synthesis-failed')); }
    };
    utterance.onerror = (event) => {
      if (owned()) this.failed(new BrowserSpeechError(event.error));
    };
    this.started = true;
    this.environment!.synthesis.speak(utterance);
  }

  private failed(error: BrowserSpeechError): void {
    const callbacks = this.callbacks;
    this.cancel();
    callbacks?.error(error);
  }

  pause(): void {
    if (!this.active) return;
    this.paused = true;
    try {
      if (this.utterance) this.environment!.synthesis.pause();
    } catch { this.failed(new BrowserSpeechError('synthesis-failed')); }
  }

  resume(): void {
    if (!this.active) return;
    this.paused = false;
    try {
      this.environment!.synthesis.resume();
      if (!this.utterance) this.enqueue();
    } catch { this.failed(new BrowserSpeechError('synthesis-failed')); }
  }

  cancel(): void {
    this.active = false;
    this.ready = false;
    this.generation++;
    this.cancelVoiceWait?.();
    this.detach();
    this.callbacks = undefined;
    if (this.started) {
      this.started = false;
      try { this.environment!.synthesis.cancel(); } catch { /* already unavailable */ }
    }
  }
}
