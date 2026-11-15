// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { speakText } from './audio.js';
import { t } from './i18n.js';
import { shared } from './state.js';


      // ---------- approval voice alerts (Agent-event broadcast) ----------
      // The Host ingests approval session events (approval/asked, approval/
      // decided) from the session/event firehose and serves them through
      // /dsh-tts-api/notify?s=N. The poller picks them up and reads a short
      // alert aloud: requests INTERRUPT the current read (high priority, the
      // agent is waiting on the decision); results announce only when idle.
      // Alerts always use Edge TTS with the configured alert voice and never
      // surface error toasts (they must not spam while the agent loops).
      export function announceNotify(item) {
        if (!shared.notify.enabled) return;
        let text = "";
        if (item.kind === "approval") {
          if (!shared.notify.approval) return;
          text = t("notify.approval.lead");
          if (item.toolName) text += item.toolName;
          if (item.reason) text += "，" + item.reason;
        } else if (item.kind === "approval-decided") {
          if (!shared.notify.approvalResult) return;
          text =
            t("notify.decided.lead") +
            (item.outcome === "granted"
              ? t("notify.decided.granted")
              : item.outcome === "rejected"
                ? t("notify.decided.rejected")
                : t("notify.decided.settled"));
        }
        if (!text) return;
        if (item.kind !== "approval" && shared.speaking) return; // idle-only
        speakText(text, "notify", () => {}, {
          provider: "edge-tts",
          voice: shared.notify.voice || "zh-CN-XiaoxuanNeural",
        });
      }
