// PCM16 mono, 24 kHz. A 40 ms frame contains 960 samples.
const second = 48000;
const frame = 1920;
const silence = Buffer.alloc(frame);

export class Playback {
  private offset = 0;
  private elapsed = 0;
  private duckedAt?: number;
  private lastVoice = 0;
  private fade = 0;

  constructor(private readonly samples: Buffer) {}

  // Repeated VAD pulses extend the pause, never the one-second lead-in.
  voice() {
    this.duckedAt ??= this.elapsed;
    this.lastVoice = this.elapsed;
  }

  next(): Buffer | undefined {
    if (this.duckedAt !== undefined) {
      const lead = this.elapsed - this.duckedAt;
      if (lead < second && this.offset < this.samples.length) {
        const data = this.read();
        for (let i = 0; i < data.length; i += 2) {
          const position = lead + i;
          const gain =
            Math.max(0.2, 1 - position / 9600) *
            Math.min(1, (second - position) / 3840);
          this.scale(data, i, gain);
        }
        return data;
      }
      // Keep aplay clocked while paused. Only the transport clock advances.
      if (lead < second * 3 || this.elapsed - this.lastVoice < second * 2) {
        this.elapsed += frame;
        return silence;
      }
      this.offset = Math.max(0, this.offset - second);
      this.duckedAt = undefined;
      this.fade = 7680;
    }
    if (this.offset >= this.samples.length) return;
    const data = this.read();
    for (let i = 0; i < data.length && this.fade > 0; i += 2, this.fade -= 2)
      this.scale(data, i, 1 - this.fade / 7680);
    return data;
  }

  private read() {
    const data = Buffer.from(
      this.samples.subarray(this.offset, this.offset + frame),
    );
    this.offset += data.length;
    this.elapsed += data.length;
    return data;
  }

  private scale(data: Buffer, i: number, gain: number) {
    data.writeInt16LE(Math.round(data.readInt16LE(i) * gain), i);
  }
}
