// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { shared } from './state.js';
import { notify } from './subscription.js';


      // ---------- toast (transient, themed error/warn notification) ----------
      // Errors that happen *outside* the settings preview (message read-aloud,
      // auto-read, chunk playback) had nowhere to land — they only reset the
      // icon and logged to console. A small fixed toast in shell.overlay makes
      // them visible: auto-dismisses, has a close button, and can carry one
      // action button (e.g. "read with Edge instead" after an RVC failure).
      export let toastTimer = null;

      // One-click diagnostic log: every user-visible failure funnels through
      // showToast (F-toast design), so hook it here to capture the failure
      // history in one place. Only trimmed text is kept, never audio/keys.
      export function logDiag(entry) {
        try {
          shared.diagLog.push(Object.assign({ at: Date.now() }, entry));
          while (shared.diagLog.length > 30) shared.diagLog.shift();
        } catch (e) { /* logging must never break playback */ }
      }

export function showToast(text, kind, action) {
        logDiag({ kind: "toast:" + (kind || "error"), text: String(text).slice(0, 200) });
        shared.toast = { text: String(text), kind: kind || "error", action: action || null };
        notify();
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          shared.toast = null;
          notify();
        }, 6000);
      }

export function dismissToast() {
        if (toastTimer) {
          clearTimeout(toastTimer);
          toastTimer = null;
        }
        shared.toast = null;
        notify();
      }

      // Edge voice used when an RVC read falls back to plain Edge TTS: reuse the
      // RVC base voice (the timbre the user picked for conversion) when it comes
      // from Edge, otherwise the configured reading voice.
      export function fallbackEdgeVoice() {
        return shared.rvc.baseVoice || shared.voice;
      }
