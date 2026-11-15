// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { speakText, stopIfSource } from './audio.js';
import { t, useI18n } from './i18n.js';
import { HeadphonesIcon } from './icons.js';
import { collectSnaps, extractText, isAssistantNode, isUserNode, logSlotPropsOnce, nodeSeq, pickAutoList, pickNodes } from './message-text.js';
import { slots } from './runtime.js';
import { saveSettings } from './settings.js';
import { shared } from './state.js';
import { showToast } from './toast.js';


      // ---------- 1) input.left: auto-read toggle + watcher ----------
      // The watcher used to require props.session.nodes with exactly
      // {kind:"assistant", messageId, seq, blocks}. Hosts that pass the
      // session via useSession/sessionId (or a renamed node shape) left this
      // effect early-returning forever, so auto-read never fired while the
      // settings preview (session-free) kept working. Accept every shape.
      // Anti-misfire rules (history must NEVER auto-read):
      //  - session switch -> silent re-baseline (opening history is silent;
      //    only live growth in the CURRENT session may speak);
      //  - bulk growth (> SYNC_BULK_NEW text nodes at once) -> history sync
      //    (refresh/async fill), silent re-baseline. A live reply arrives as
      //    one text node per completion; only a tiny (<=3 msg) history
      //    async-filling right after a switch can still blip once.
      export const SYNC_BULK_NEW = 3;

      // A user-side latch only counts once it has AGED: history hydration
      // delivers user-then-assistant renders milliseconds apart, while a live
      // exchange always spans the agent run (seconds). Same-render batches
      // stay silent (live causality makes them impossible; history fill does
      // exactly this).
      export const USER_LATCH_AGE_MS = 2000;

export function AutoReadToggle(props) {
        useI18n();
        const [on, setOn] = React.useState(shared.autoRead);
        React.useEffect(
          () => () => {
            stopIfSource("auto");
          },
          [],
        );
        // Snapshots from every content hook the host provides (fixed order).
        // Real-host logs show useSession carries only queue state (no nodes);
        // the message history lives behind a conversation hook, so the watch
        // source is picked dynamically (first list with assistant text).
        const snaps = collectSnaps(props);
        const legacyNodes = pickNodes(props && props.session);
        const picked = pickAutoList(snaps) ||
          (legacyNodes ? { name: "props.session", nodes: legacyNodes } : null);
        const nodes = picked ? picked.nodes : null;
        // Union of every snapshot list: user-side observation must NOT depend
        // on the picked (assistant-text) list — a user-only render would
        // otherwise be skipped and its latch lost.
        const snapLists = [];
        for (const entry of snaps) {
          const nl = pickNodes(entry.snap);
          if (nl && nl.length) snapLists.push(nl);
        }
        const sessSnap = snaps.length ? snaps[0].snap : null;
        // Stable per-session key (no data-source suffix): the watch source
        // legitimately switches from "none" to a hook list as a fresh
        // conversation fills in, and the baseline must survive that switch.
        const key = (props && props.sessionId) ||
          (sessSnap && sessSnap.sessionId) || "default";
        // The REAL session id for the archived-session guard. "default" is
        // only a watch-key fallback (no session bound), so it must never be
        // treated as a session id — otherwise an archived session would be
        // mis-detected and a live one missed.
        const watchSessionId = (props && props.sessionId) ||
          (sessSnap && sessSnap.sessionId) || null;
        logSlotPropsOnce("conversation.input.left", props, snaps);
        React.useEffect(() => {
          // Session switch (module-level, survives remounts): opening a
          // historical conversation must stay silent no matter what arrives.
          const switched = shared.lastWatchKey !== undefined &&
            shared.lastWatchKey !== key;
          shared.lastWatchKey = key;
          let maxSeq = -1;
          let newest = null;
          let fresh = 0;
          let userMax = -1;
          const prev = shared.lastSeqBySession.get(key);
          const prevUser = shared.userSeqSeen.get(key);
          // User-side observation runs over the UNION of snapshot lists so a
          // user-only render (picked list absent) still latches.
          for (const nl of snapLists) {
            let uidx = 0;
            for (const n of nl) {
              uidx++;
              if (!n || typeof n !== "object") continue;
              if (!isUserNode(n)) continue;
              const sq = nodeSeq(n);
              const rank = sq !== null ? sq : uidx;
              if (rank > userMax) userMax = rank;
            }
          }
          if (nodes) {
            let idx = 0;
            for (const n of nodes) {
              idx++;
              if (!n || typeof n !== "object") continue;
              if (!isAssistantNode(n)) continue;
              // Text-bearing nodes only: object-map stores (locations, call
              // records) may carry ids but no readable text; electing them as
              // "newest" would swallow real messages behind an empty cursor.
              const body = extractText(n);
              if (!body.trim()) continue;
              const sq = nodeSeq(n);
              const rank = sq !== null ? sq : idx;
              if (prev !== undefined && rank > prev) fresh++;
              if (rank > maxSeq) {
                maxSeq = rank;
                newest = n;
              }
            }
          }
          // Liveness latch, PERSISTENT per key (updated on EVERY render, even
          // silent ones): speech needs proof this session is alive in this
          // page lifetime. Feeders: (1) agent visibly working (running/queue/
          // pending/partial); (2) user-side growth, but only once AGED past
          // USER_LATCH_AGE_MS — history hydration bursts user-then-assistant
          // renders milliseconds apart, a live exchange always spans seconds.
          // First-sight user nodes only record (they may be history). Idle
          // histories opened after refresh/switch never latch and stay silent
          // at ANY size, including <= SYNC_BULK_NEW tiny ones.
          const now = Date.now();
          let lively = shared.livelySeen.get(key) === true;
          let livelySrc = lively ? (shared.livelySrc.get(key) || "latch") : "none";
          if (!lively) {
            for (const entry of snaps) {
              const s = entry.snap;
              if (!s || typeof s !== "object") continue;
              let hit = null;
              if (s.running === true) hit = "running";
              else if (Array.isArray(s.queue) && s.queue.length) hit = "queue";
              else if (Array.isArray(s.pendingSubmissions) && s.pendingSubmissions.length) hit = "pending";
              else if (Array.isArray(s.runningCalls) && s.runningCalls.length) hit = "calls";
              else if (s.partial !== undefined && s.partial !== null) hit = "partial";
              if (hit) {
                shared.livelySeen.set(key, true);
                shared.livelySrc.set(key, entry.name + ":" + hit);
                lively = true;
                livelySrc = entry.name + ":" + hit;
                break;
              }
            }
          }
          if (prevUser === undefined) shared.userSeqSeen.set(key, userMax);
          else if (userMax > prevUser) {
            shared.userSeqSeen.set(key, userMax);
            shared.userLatchAt.set(key, now);
          }
          if (!lively) {
            const uAt = shared.userLatchAt.get(key);
            if (uAt !== undefined && (now - uAt) >= USER_LATCH_AGE_MS) {
              lively = true;
              livelySrc = "user+" + (now - uAt) + "ms";
            }
          }
          if (switched || prev === undefined) {
            // New session key (switch, remount, or first sight incl. refresh):
            // record the baseline WITHOUT speaking so history never replays.
            // An empty session baselines at -1, so its very first live reply
            // (maxSeq > -1, same key, small growth, latched lively) WILL speak.
            shared.lastSeqBySession.set(key, maxSeq);
            return;
          }
          if (fresh > SYNC_BULK_NEW) {
            // Bulk fill after the baseline (refresh/async history load):
            // follow silently instead of reading the whole backlog aloud.
            shared.lastSeqBySession.set(key, maxSeq);
            return;
          }
          if (newest && maxSeq > prev) {
            shared.lastSeqBySession.set(key, maxSeq);
            if (shared.autoRead && lively) {
              const text = extractText(newest);
              if (text.trim()) {
                // Decision audit: pasted from the console this line alone
                // tells which feeder authorized the speech.
                try {
                  console.info("[tts] auto-read speak key=" + key +
                    " fresh=" + fresh + " src=" + livelySrc + " seq=" + maxSeq);
                } catch (e) {}
                speakText(
                  text,
                  "auto",
                  msg => showToast(t("synthFail") + msg, "error"),
                  { sessionId: watchSessionId },
                );
              }
            }
          }
        });
        const onClick = () => {
          const next = !shared.autoRead;
          shared.autoRead = next;
          saveSettings();
          setOn(next);
          if (!next) stopIfSource("auto");
        };
        return <button type="button" className="dsh-tts-auto-pill" data-active={on || undefined} aria-label={on ? t("autoRead.on") : t("autoRead.off")} aria-pressed={on || undefined} data-tts-tip={on
              ? t("autoRead.on.title")
              : t("autoRead.off.title")} onClick={onClick}>{HeadphonesIcon()}<span className="dsh-tts-auto-label">{t("autoRead.label")}</span><span className="dsh-tts-auto-dot" /></button>;
      }

export function mount(): void {
  slots.inject("conversation.input.left", () =>
          slots.register(
            { name: "conversation.input.left", key: "tts-autoread", id: "tts-autoread", order: 20 },
            AutoReadToggle,
          ),
        );
}

