// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts

      // --- Scroll-follow v2 state: apply-scope singleton so BOTH speakText
      // (new-read re-latch) and TtsReadingOverlay (tick / takeover / resume)
      // share the SAME object. Must NOT live inside the component (each render
      // would recreate it: speakText would throw ReferenceError AND latch-off
      // would be lost on next render).
      export const ttsFollow = { latched: true, touchActive: false, selfUntil: 0 };
