// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { syncArchivedSessions } from './archive.js';
import { stopSpeaking } from './audio.js';
import { t, useI18n } from './i18n.js';
import { announceNotify } from './notify.js';
import { ctx, slots } from './runtime.js';
import { shared } from './state.js';
import { useSharedForce } from './subscription.js';
import { dismissToast } from './toast.js';




      // ---------- autoplay unlock ----------
      // Browsers block programmatic audio playback until a user gesture. Capture
      // the very first user interaction to eagerly lift that restriction for both
      // the shared Web Audio context and the <audio> host, so a read (or an
      // auto-read) started right after isn't silently blocked by autoplay policy.
      // ~50ms silent WAV (8000Hz mono) used only to "unlock" the <audio> path.
      export const SILENT_WAV =
        "data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

export let authUnlockEl = null;

export function unlockAudio() {
        try {
          if (typeof window !== "undefined") {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!shared.audioCtx && AC) shared.audioCtx = new AC();
            const c = shared.audioCtx;
            if (c && c.state === "suspended") c.resume().catch(() => {});
          }
        } catch (e) {}
        try {
          if (!authUnlockEl && typeof document !== "undefined") {
            authUnlockEl = document.createElement("audio");
            authUnlockEl.muted = true;
            authUnlockEl.style.display = "none";
            authUnlockEl.setAttribute("src", SILENT_WAV);
            authUnlockEl.load();
            document.body.appendChild(authUnlockEl);
          }
        } catch (e) {}
        if (authUnlockEl) {
          try {
            authUnlockEl.play().catch(() => {});
          } catch (e) {}
        }
      }

export function setupAutoplayUnlock() {
        const events = ["pointerdown", "pointerup", "keydown", "touchstart", "mousedown"];
        const handler = () => {
          unlockAudio();
          for (const ev of events) {
            try {
              document.removeEventListener(ev, handler, true);
            } catch (e) {}
          }
        };
        for (const ev of events) {
          try {
            document.addEventListener(ev, handler, true);
          } catch (e) {}
        }
        return () => {
          for (const ev of events) {
            try {
              document.removeEventListener(ev, handler, true);
            } catch (e) {}
          }
        };
      }


      // ---------- keyboard shortcuts (a11y) ----------
      // Esc or S stops the current read-aloud (and clears any active RVC chunked
      // job). Guarded so it never fires while the user is typing in an input /
      // textarea / contenteditable — avoids hijacking normal editing keys.
      export function setupKeyboardShortcuts() {
        const handler = e => {
          try {
            const t = e.target;
            const tag = t && t.tagName ? String(t.tagName).toLowerCase() : "";
            const editable =
              tag === "input" ||
              tag === "textarea" ||
              tag === "select" ||
              (t && t.isContentEditable);
            if (editable) return;
            const k = String(e.key || "").toLowerCase();
            if ((k === "escape" || k === "s") && shared.speaking) {
              e.preventDefault();
              stopSpeaking();
            }
          } catch (err) {}
        };
        try {
          document.addEventListener("keydown", handler, true);
        } catch (e) {}
        return () => {
          try {
            document.removeEventListener("keydown", handler, true);
          } catch (e) {}
        };
      }


      // ---------- audio host (hidden <audio> in shell.overlay) ----------
      export function TtsAudioHost() {
        React.useEffect(
          () => () => {
            shared.audioEl = null;
          },
          [],
        );
        return <audio ref={el => {
            shared.audioEl = el;
          }} style={{ display: "none" }} preload="auto" />;
      }


      // ---------- archived-session guard (shell.overlay, root scope) ----------
      // Archiving a session drops it from the sidebar workspace list. The
      // conversation view may still be mounted, so a read that was already
      // running kept speaking for a session the user can no longer see —
      // "archived a reading session, the audio kept going" was reported as
      // unreasonable behaviour. This guard closes that gap:
      //   - `useWorkspaces` is a ROOT standard hook (dsh-client-ui-workspace
      //     provides `workspaces: workspaces.list`), so it is available in the
      //     root-scoped shell.overlay regardless of which session is open.
      //   - Its snapshot carries `archivedSessionIds`; the Host pushes an
      //     `archived` increment whenever the archive set changes.
      //   - When the session being read appears in that set, the read stops.
      // The guard is INVISIBLE (renders null) and never blocks: a missing
      // hook (older host / preview harness) just disables the guard.
      export function TtsSessionGuard(props) {
        const useWorkspaces = props && props.useWorkspaces;
        // The hook may be absent (older host, preview harness). Keep this
        // component hook-free so it can return null unconditionally, and put
        // the real subscription in a child that only mounts when the hook is
        // there — a conditional hook call would break React's hook order.
        if (typeof useWorkspaces !== "function") return null;
        return <TtsArchiveWatcher useWorkspaces={useWorkspaces} />;
      }

      // Watches the workspace archive set. The selector returns the archive
      // array; the snapshot store keeps a stable array reference until the
      // set actually changes, so this re-renders only on a real change.
      export function TtsArchiveWatcher({ useWorkspaces }) {
        const archived = useWorkspaces(s =>
          s && Array.isArray(s.archivedSessionIds) ? s.archivedSessionIds : null,
        );
        React.useEffect(() => {
          if (!archived) return;
          // syncArchivedSessions stops the read when the session being read
          // is among the archived ones, and reports that it did.
          if (syncArchivedSessions(archived)) {
            try {
              console.info("[tts] read stopped: session archived");
            } catch (e) {}
          }
        }, [archived]);
        return null;
      }


      // ---------- toast host (transient notifications in shell.overlay) ----------
      export function TtsToastHost() {
        useI18n();
        useSharedForce();
        const toast = shared.toast;
        if (!toast) return null;
        const node = <div className={"dsh-tts-toast dsh-tts-toast-" + toast.kind} role="alert"><span className="dsh-tts-toast-text">{toast.text}</span>{toast.action
            ? <button type="button" className="dsh-tts-toast-action" onClick={() => {
                    const fn = toast.action.onClick;
                    dismissToast();
                    if (typeof fn === "function") fn();
                  }}>{toast.action.label}</button>
            : null}<button type="button" className="dsh-tts-toast-close" aria-label={t("toast.dismiss")} onClick={dismissToast}>{"✕"}</button></div>;
        return node;
      }


      // ---------- approval alert poller (invisible, in shell.overlay) ----------
      // Polls /dsh-tts-api/notify?s=N every few seconds for new approval events
      // and announces them aloud. The first successful poll only syncs the
      // cursor (baseline) so a refresh doesn't replay stale alerts.
      export function TtsNotifyPoller() {
        React.useEffect(() => {
          let alive = true;
          let timer = null;
          const poll = async () => {
            try {
              const r = await fetch(
                "/dsh-tts-api/notify?s=" + shared.notifyCursor,
              );
              const d = await r.json().catch(() => null);
              if (!alive || !d || !Array.isArray(d.items)) return;
              const latest = Number(d.latest) || shared.notifyCursor;
              if (!shared.notifyBaselined) {
                shared.notifyBaselined = true;
                shared.notifyCursor = Math.max(shared.notifyCursor, latest);
                return;
              }
              shared.notifyCursor = Math.max(shared.notifyCursor, latest);
              if (!d.items.length) return;
              for (const item of d.items) {
                try {
                  announceNotify(item);
                } catch (e) { /* one bad item must not stop the loop */ }
              }
            } catch (e) { /* poll again later */ }
          };
          timer = setInterval(poll, 4000);
          poll();
          return () => {
            alive = false;
            if (timer) clearInterval(timer);
          };
        }, []);
        return null;
      }

export function mount(): void {
  ctx.effect(setupAutoplayUnlock, "dsh-plugin-tts: autoplay unlock");
  ctx.effect(setupKeyboardShortcuts, "dsh-plugin-tts: keyboard shortcuts");
  slots.inject("shell.overlay", () =>
          slots.register(
            { name: "shell.overlay", key: "tts-audio-host", id: "tts-audio-host", order: 1000 },
            TtsAudioHost,
          ),
        );
  slots.inject("shell.overlay", () =>
          slots.register(
            { name: "shell.overlay", key: "tts-session-guard", id: "tts-session-guard", order: 1003 },
            TtsSessionGuard,
          ),
        );
  slots.inject("shell.overlay", () =>
          slots.register(
            { name: "shell.overlay", key: "tts-toast-host", id: "tts-toast-host", order: 1001 },
            TtsToastHost,
          ),
        );
  slots.inject("shell.overlay", () =>
          slots.register(
            { name: "shell.overlay", key: "tts-notify-poller", id: "tts-notify-poller", order: 1002 },
            TtsNotifyPoller,
          ),
        );
}

