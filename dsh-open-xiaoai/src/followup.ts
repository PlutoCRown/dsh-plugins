import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import {
  localVoiceOriginSchema,
  type LocalVoiceOrigin,
  type Agent,
  type Settings,
} from './types.js';
import type { Transport } from './transport.js';

const result = z.union([
  z.strictObject({
    text: z.string().trim().min(1).max(4000),
    origin: localVoiceOriginSchema.optional(),
  }),
  z.strictObject({ activity: z.literal(true) }),
]);
const words = (value: string) =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function recognizer(
  home: string,
  text: (value: string, origin?: LocalVoiceOrigin) => void,
  fail: () => void,
  done: () => void,
  activity: () => void,
) {
  const worker = spawn(
    join(home, '.venv/bin/python'),
    ['-u', join(home, 'followup.py'), '--report-source'],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        HF_HUB_OFFLINE: '1',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  );
  worker.on('error', fail);
  worker.stdin.on('error', fail);
  worker.on('close', (code) => (code === 0 ? done() : fail()));
  createInterface({ input: worker.stdout }).on('line', (line) => {
    try {
      const event = result.parse(JSON.parse(line));
      if ('activity' in event) activity();
      else text(event.text, event.origin);
    } catch {
      fail();
    }
  });
  return {
    send(data: Buffer, reference = false) {
      // Bound the queue while the local model loads. Zero length marks playback.
      if (worker.stdin.writableLength > 640000) return fail();
      const size = Buffer.alloc(4);
      size.writeInt32LE(reference ? -data.length : data.length);
      worker.stdin.write(size);
      if (data.length) worker.stdin.write(data);
    },
    end() {
      worker.stdin.end();
    },
    stop() {
      worker.kill('SIGKILL');
    },
  };
}

interface Window {
  agent: Agent;
  cancel: AbortController;
  capture: AbortController;
  worker: ReturnType<typeof recognizer>;
  idle?: ReturnType<typeof setTimeout>;
  drain?: ReturnType<typeof setTimeout>;
  listening: boolean;
  waiting: boolean;
  playbackOnly: boolean;
  idlePending: boolean;
}

export class FollowUp {
  onWaiting?: (active: boolean) => void;
  private current?: Window;
  private error = false;
  private playing = false;
  private resumeAt = 0;
  private synthesizing = false;
  private referenceText?: string;
  private hasReference = false;
  private lastReference?: string;
  onActivity?: () => void;

  constructor(
    private device: Pick<Transport, 'capture' | 'speakerSignal'>,
    private home: string,
    private settings: () => Settings,
    private deliver: (
      agent: Agent,
      text: string,
      signal: AbortSignal,
      origin: LocalVoiceOrigin,
    ) => Promise<void>,
    private create = recognizer,
    private waitMs = 5000,
  ) {}
  get state() {
    const w = this.current;
    if (!w || w.capture.signal.aborted) return this.error ? 'error' : 'off';
    if (this.playing) return this.hasReference ? 'duplex' : 'playing';
    return w.waiting && w.listening
      ? 'waiting'
      : w.listening
        ? 'listening'
        : 'off';
  }
  get owner() {
    return this.current?.agent;
  }
  private allowed(agent: Agent, playbackOnly = false) {
    const s = this.settings();
    return (
      (playbackOnly ? s.bargeIn : s.continuous) &&
      s.enabled &&
      s.takeover &&
      s.targetSession === agent.session.id
    );
  }
  // Called only on a real user message claimed by the selected agent.
  turn(agent: Agent, voice: boolean) {
    if (!voice || !this.allowed(agent)) {
      if (this.owner === agent && this.current) {
        if (this.playing && this.referenceText && this.allowed(agent, true))
          this.current.playbackOnly = true;
        else this.stop();
      }
      return;
    }
    this.open(agent, false);
  }
  private open(agent: Agent, playbackOnly: boolean) {
    const existing = this.current;
    if (existing?.agent === agent && !existing.capture.signal.aborted) {
      clearTimeout(existing.idle);
      existing.idle = undefined;
      existing.waiting = false;
      if (!playbackOnly) {
        existing.playbackOnly = false;
        existing.idlePending = false;
      }
      return;
    }
    this.stop();
    const cancel = new AbortController(),
      capture = new AbortController();
    let peer: AbortSignal;
    try {
      peer = this.device.speakerSignal;
    } catch {
      return;
    }
    if (peer.aborted) return;
    const fail = () => {
      if (this.current?.cancel !== cancel) return;
      this.stop();
      this.error = true;
    };
    const deliveries = new Set<Promise<void>>();
    const worker = this.create(
      this.home,
      (value, captured) => {
        if (
          this.current?.cancel !== cancel ||
          !this.allowed(agent, this.current.playbackOnly)
        )
          return;
        if (this.playing && !this.hasReference) return;
        const reference = this.playing
          ? this.referenceText
          : Date.now() < this.resumeAt + 1000
            ? this.lastReference
            : undefined;
        if (reference?.includes(words(value))) return;
        // Only old workers lack capture metadata. ASR can finish after playback ends.
        const origin =
          captured ?? (this.hasReference ? 'playback' : 'continuous');
        const delivery = this.deliver(
          agent,
          value,
          cancel.signal,
          origin,
        ).catch(fail);
        deliveries.add(delivery);
        void delivery.finally(() => deliveries.delete(delivery));
      },
      fail,
      () => {
        if (this.current?.cancel !== cancel) return;
        if (!capture.signal.aborted) return fail();
        // At EOF the last phrase can still be claiming its DSH inbox slot.
        void Promise.all(deliveries).then(() => {
          if (this.current?.cancel === cancel) this.stop();
        });
      },
      () => {
        if (
          this.current?.cancel === cancel &&
          this.hasReference &&
          !capture.signal.aborted &&
          this.allowed(agent, true)
        )
          this.onActivity?.();
      },
    );
    const w: Window = {
      agent,
      cancel,
      capture,
      worker,
      listening: false,
      waiting: false,
      playbackOnly,
      idlePending: false,
    };
    this.current = w;
    capture.signal.addEventListener('abort', () => this.onWaiting?.(false), {
      once: true,
    });
    peer.addEventListener('abort', () => this.stop(), {
      once: true,
      signal: cancel.signal,
    });
    void this.device
      .capture(capture.signal, (data) => {
        if (
          capture.signal.aborted ||
          (this.playing && !this.hasReference) ||
          Date.now() < this.resumeAt
        )
          return;
        if (!w.listening && w.waiting) this.onWaiting?.(true);
        w.listening = true;
        worker.send(data);
      })
      .catch(fail);
  }
  private waitForSpeech(w: Window) {
    if (w.waiting || w.capture.signal.aborted) return;
    w.waiting = true;
    if (w.listening) this.onWaiting?.(true);
  }
  idle(agent: Agent) {
    const w = this.current;
    if (w?.agent !== agent || w.idle || w.capture.signal.aborted) return;
    if (this.playing || this.synthesizing) {
      w.idlePending = true;
      return;
    }
    w.idlePending = false;
    this.waitForSpeech(w);
    w.idle = setTimeout(() => {
      if (this.current !== w) return;
      // Stop the microphone at the deadline. Finish decoding already received audio only.
      w.capture.abort();
      w.worker.end();
      w.drain = setTimeout(() => this.stop(), 4000);
    }, this.waitMs);
  }
  synthesis(active: boolean) {
    this.synthesizing = active;
    const w = this.current;
    if (!active && w?.idlePending) this.idle(w.agent);
  }
  reference(frame: Buffer) {
    const w = this.current;
    if (
      !this.playing ||
      !this.referenceText ||
      !w ||
      w.capture.signal.aborted ||
      !this.allowed(w.agent, true)
    )
      return;
    this.hasReference = true;
    w.worker.send(frame, true);
  }
  playback(active: boolean, agent?: Agent, text?: string) {
    const wasDuplex = this.hasReference;
    if (!active) this.lastReference = this.referenceText;
    this.playing = active;
    this.hasReference = false;
    this.referenceText = active && text ? words(text) : undefined;
    if (active && agent && this.referenceText && this.allowed(agent, true))
      this.open(agent, true);
    if (!active) this.resumeAt = Date.now() + 250;
    const w = this.current;
    if (!w || w.capture.signal.aborted) return;
    if (active) {
      if (w.idle) {
        clearTimeout(w.idle);
        w.idle = undefined;
        w.idlePending = true;
      }
      w.worker.send(Buffer.alloc(0));
    } else if (w.playbackOnly) {
      this.stop();
    } else {
      if (wasDuplex) w.worker.send(Buffer.alloc(0));
      this.waitForSpeech(w);
      if (w.idlePending) this.idle(w.agent);
    }
  }
  stop() {
    const w = this.current;
    this.current = undefined;
    this.lastReference = undefined;
    this.hasReference = false;
    this.error = false;
    if (!w) return;
    clearTimeout(w.idle);
    clearTimeout(w.drain);
    w.capture.abort();
    w.cancel.abort();
    w.worker.stop();
  }
}
