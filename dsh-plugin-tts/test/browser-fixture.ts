import type { SpeechEnvironment } from '../src/client/browser-speech.js';

export class FakeUtterance {
  voice: SpeechSynthesisVoice | null = null;
  lang = '';
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(public text = '') {}
}

export function fakeSpeech() {
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const spoken: FakeUtterance[] = [];
  const engine = {
    voices: [] as SpeechSynthesisVoice[],
    paused: false,
    cancelled: 0,
    pauses: 0,
    resumes: 0,
    getVoices() { return this.voices; },
    speak(utterance: SpeechSynthesisUtterance) {
      const fake = utterance as unknown as FakeUtterance;
      spoken.push(fake);
      fake.onstart?.();
    },
    cancel() { this.cancelled++; },
    pause() { this.paused = true; this.pauses++; },
    resume() { this.paused = false; this.resumes++; },
    addEventListener(_type: string, callback: EventListenerOrEventListenerObject | null) {
      if (callback) listeners.add(callback);
    },
    removeEventListener(_type: string, callback: EventListenerOrEventListenerObject | null) {
      if (callback) listeners.delete(callback);
    },
  };
  const environment: SpeechEnvironment = {
    synthesis: engine,
    Utterance: FakeUtterance as unknown as SpeechEnvironment['Utterance'],
  };
  return {
    engine, spoken, listeners, environment,
    voicesChanged() {
      for (const callback of [...listeners]) {
        const event = new Event('voiceschanged');
        if (typeof callback === 'function') callback(event);
        else callback.handleEvent(event);
      }
    },
  };
}

export const voice: SpeechSynthesisVoice = {
  voiceURI: 'test-local-voice', name: 'Local test', lang: 'zh-CN', localService: true, default: true,
};

export function speechCallbacks() {
  const progress: number[][] = [];
  const errors: string[] = [];
  let ended = 0;
  return {
    progress, errors,
    get ended() { return ended; },
    callbacks: {
      progress(index: number, total: number) { progress.push([index, total]); },
      ended() { ended++; },
      error(error: { code: string }) { errors.push(error.code); },
    },
  };
}
