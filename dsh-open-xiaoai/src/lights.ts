import script from './dialogue-led.sh' with { type: 'text' };
import type { Agent, Settings } from './types.js';

const effects = { off: 0, listening: 1, thinking: 2, speaking: 3 };
export type Effect = keyof typeof effects;

export function lightCommand(effect: Effect) {
  return 'set -- ' + effects[effect] + '\n' + script;
}

// Serialize state changes with lease renewals. Slow device commands must
// never block a voice turn or replay a stale intermediate animation.
export class DialogueLights {
  private agent?: Agent;
  private synthesizing = false;
  private playing = false;
  private waiting = false;
  private desired: Effect = 'off';
  private timer?: ReturnType<typeof setTimeout>;
  private queue = Promise.resolve();
  private revision = 0;
  failed = false;
  constructor(
    private settings: () => Settings,
    private send: (effect: Effect) => Promise<void>,
    private renewMs = 3000,
  ) {}
  turn(agent: Agent, voice: boolean) {
    this.agent = voice ? agent : undefined;
    this.waiting = false;
    this.sync();
  }
  idle(agent: Agent) {
    if (this.agent !== agent) return;
    this.agent = undefined;
    this.sync();
  }
  synthesis(active: boolean) {
    this.synthesizing = active;
    this.sync();
  }
  playback(active: boolean) {
    this.playing = active;
    if (active) this.synthesizing = false;
    this.sync();
  }
  listening(active: boolean) {
    this.waiting = active;
    this.sync();
  }
  sync() {
    const s = this.settings();
    if (!s.enabled || !s.takeover || !s.targetSession) return this.reset();
    const next = !s.dialogueLights
      ? 'off'
      : this.playing
        ? 'speaking'
        : this.synthesizing
          ? 'thinking'
          : this.waiting && s.continuous
            ? 'listening'
            : this.agent
              ? 'thinking'
              : 'off';
    return this.set(next);
  }
  reset() {
    this.agent = undefined;
    this.synthesizing = this.playing = this.waiting = false;
    return this.set('off');
  }
  private set(next: Effect, renew = false) {
    if (!renew && this.desired === next) return this.queue;
    this.desired = next;
    clearTimeout(this.timer);
    const revision = ++this.revision;
    this.queue = this.queue.then(async () => {
      if (revision !== this.revision) return;
      try {
        await this.send(next);
        this.failed = false;
      } catch {
        this.failed = next !== 'off';
      }
      if (revision === this.revision && next !== 'off') {
        this.timer = setTimeout(() => void this.set(next, true), this.renewMs);
        this.timer.unref();
      }
    });
    return this.queue;
  }
}
