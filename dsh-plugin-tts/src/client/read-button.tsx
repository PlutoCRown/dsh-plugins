// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { cycleSpeed, downloadText, formatRate, speakText, togglePause } from './audio.js';
import { t, useI18n } from './i18n.js';
import { DownloadIcon, EqualizerIcon, PauseIcon, PlayIcon, SpeakerIcon } from './icons.js';
import { collectSnaps, domTextForEl, logSlotPropsOnce, resolveMessageText } from './message-text.js';
import { plainText } from './preprocess.js';
import { slots } from './runtime.js';
import { shared } from './state.js';
import { useSharedForce } from './subscription.js';
import { showToast } from './toast.js';


      // ---------- 2) assistant-actions: per-message read-aloud button ----------
      // Robust counterpart of the auto-read fix: the button used to resolve
      // text only via useSession(s => s.nodes) + kind/messageId/blocks. Any
      // host skew left plain === "" which forced `disabled` -> a permanently
      // grey, unclickable button (while preview/TTS itself was healthy). Now
      // the button resolves from direct props, any snapshot shape, and the
      // surrounding DOM, and stays clickable so a failure surfaces a toast
      // instead of a dead control.
      export function ReadAloudButton(props) {
        useI18n();
        useSharedForce();
        const snaps = collectSnaps(props);
        logSlotPropsOnce("conversation.chat.assistant-actions", props, snaps);
        const raw = resolveMessageText(props, snaps);
        const btnRef = React.useRef(null);
        // Session this message belongs to (session-scoped slots receive it as
        // a plain prop). The archived-session guard needs it to know WHICH
        // session must stop when it leaves the workspace.
        const sessionId = (props && props.sessionId) ||
          (snaps.length && snaps[0].snap && snaps[0].snap.sessionId) || null;
        const [domText, setDomText] = React.useState("");
        React.useEffect(() => {
          if (raw && raw.trim()) return;
          let t = "";
          try {
            t = domTextForEl(btnRef.current);
          } catch (e) { t = ""; }
          if (t && t !== domText) setDomText(t);
        });
        const plain = plainText(raw) || plainText(domText);
        const resolveTarget = () => {
          if (plain) return plain;
          try {
            return plainText(domTextForEl(btnRef.current));
          } catch (e) { return ""; }
        };
        const isPlaying =
          shared.speaking && !!plain && shared.currentText === plain;
        const cp = shared.chunkProgress;
        const playingLabel = isPlaying
          ? cp && cp.total > 1
            ? t("stopRead.part.lead") + cp.index + "/" + cp.total + t("stopRead.part.tail", { total: cp.total })
            : t("stopRead")
          : t("readThisMessage");
        const onClick = () => {
          const target = resolveTarget();
          if (!target) {
            showToast(t("synthFail") + t("emptyText"), "error");
            return;
          }
          // Anchor the real message element: climb from the button to the
          // nearest ancestor holding the message text AND a real box.
          // (A bare DIV with display:contents has text but height 0 — the old
          // climb stopped there and follow guarded every tick as bad-target.)
          try {
            shared.readingMsgEl = null;
            shared.readingMsgKey = null;
            let el = btnRef.current ? btnRef.current.parentElement : null;
            let best = null;
            let depth = 0;
            const climbLog = [];
            // Prefer the flowItem (single message item) over the column root:
            // the column holds the WHOLE conversation (len 6572 vs target 434)
            // so ratio-over-column barely moves and lags ~10s. A class match
            // on flowItem/message/item wins even if its current text is short
            // (virtualized bodies report len=38 while collapsed).
            const ITEM_RE = /flowitem|flow-item|message|msg-item|chat-item|list-item/i;
            while (el && depth < 10) {
              let len = 0;
              let h = 0;
              try { len = ((el.innerText || el.textContent) || "").trim().length; } catch (e) {}
              try { h = el.getBoundingClientRect ? el.getBoundingClientRect().height : 0; } catch (e) {}
              const cls = String(el.className || "");
              climbLog.push((el.tagName || "?") + "." + cls.slice(0, 40) + " len=" + len + " h=" + Math.round(h));
              if (h > 60 && (ITEM_RE.test(cls) || (len > 100 && len < Math.max(800, target.length * 3)))) {
                best = el;
                if (ITEM_RE.test(cls)) break;
              }
              if (len > Math.max(500, target.length * 0.6) && h > 60 && !/column|list|container|scroll|content/i.test(cls)) break;
              el = el.parentElement;
              depth++;
            }
            try {
              window.__dshTtsClimbLog = { at: Date.now(), targetLen: target.length, layers: climbLog,
                anchored: best ? ((best.tagName || "?") + "." + String(best.className || "").slice(0, 40)) : null };
            } catch (e) {}
            if (best) {
              try { shared.readingMsgEl = new WeakRef(best); } catch (e) { shared.readingMsgEl = null; }
              // Fingerprint for re-location: host React re-renders detach the
              // anchored node, so follow re-finds it by text, not by reference.
              try {
                const bt = ((best.innerText || best.textContent) || "").trim().replace(/\s+/g, " ");
                shared.readingMsgKey = { head: bt.slice(0, 40), len: bt.length };
              } catch (e) {}
            }
          } catch (e) {}
          speakText(target, "manual", msg => {
            // In RVC/Index/Cloud mode offer one-click "read with Edge instead" —
            // always available, independent of the opt-in auto-fallback toggle.
            const action =
              shared.provider === "rvc" || shared.provider === "index-tts2" || shared.provider === "cosyvoice" || shared.provider === "google-cloud-tts" || shared.provider === "gpt-sovits"
                ? {
                    label: t("toast.useEdge"),
                    onClick: () =>
                      speakText(target, "manual", null, { provider: "edge-tts", sessionId }),
                  }
                : null;
            showToast(t("synthFail") + msg, "error", action);
          }, { sessionId });
        };
        const [dlErr, setDlErr] = React.useState(null);
        const dlTimer = React.useRef(null);
        const onDlError = msg => {
          setDlErr(msg);
          if (dlTimer.current) clearTimeout(dlTimer.current);
          dlTimer.current = setTimeout(() => setDlErr(null), 3500);
        };
        const onDownload = e => {
          e.stopPropagation();
          const target = resolveTarget();
          if (!target) {
            onDlError(t("emptyText"));
            return;
          }
          downloadText(target, onDlError);
        };
        const controls = isPlaying
          ? [
              ...(cp && cp.total > 1
                ? [
                    <span className="dsh-tts-chunk-pill" data-tts-tip={playingLabel} aria-hidden={true}>{cp.index + "/" + cp.total}</span>,
                  ]
                : []),
              <button type="button" className="dsh-tts-action dsh-tts-mini-pause" aria-label={shared.paused ? t("mini.resume") : t("mini.pause")} data-tts-tip={shared.paused ? t("mini.resume") : t("mini.pause")} onClick={e => {
                    e.stopPropagation();
                    togglePause();
                  }}>{shared.paused ? PlayIcon() : PauseIcon()}</button>,
              <button type="button" className="dsh-tts-action dsh-tts-mini-speed" aria-label={t("mini.speed")} data-tts-tip={t("mini.speedTip")} onClick={e => {
                    e.stopPropagation();
                    cycleSpeed();
                  }}><span className="dsh-tts-speed-label">{formatRate(shared.rate)}</span></button>,
            ]
          : [];
        // NOTE: no `disabled` here on purpose. An empty lookup used to freeze
        // the button grey and unclickable with zero feedback; now a click
        // re-resolves (props + DOM) and toasts when there is truly no text.
        return <div className="dsh-tts-mini" ref={btnRef}>{controls}<button type="button" className="dsh-tts-action dsh-tts-action-dl" aria-label={t("download.audio")} data-tts-tip={t("download.audio")} onClick={onDownload}>{DownloadIcon()}</button><button type="button" className="dsh-tts-action" data-active={isPlaying || undefined} aria-label={playingLabel} data-tts-tip={playingLabel} onClick={onClick}>{isPlaying ? EqualizerIcon() : SpeakerIcon()}</button>{dlErr
            ? <span className="dsh-tts-dl-err" role="alert">{dlErr}</span>
            : null}</div>;
      }

export function mount(): void {
  slots.inject("conversation.chat.assistant-actions", () =>
          slots.register(
            {
              name: "conversation.chat.assistant-actions",
              key: "tts-read",
              id: "tts-read",
              order: 20,
            },
            ReadAloudButton,
          ),
        );
}

