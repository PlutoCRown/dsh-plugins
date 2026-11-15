// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { togglePause } from './audio.js';
import { ttsFollow } from './follow.js';
import { t, useI18n } from './i18n.js';
import { slots } from './runtime.js';
import { shared } from './state.js';
import { notify, useSharedForce } from './subscription.js';


      // ---------- reading focus overlay (vertical-center floating indicator) ----------
      // Shared helper for scroll-to-centre. (The old box-shadow sentence
      // highlight was removed as ugly; _ttsClearHighlight only sweeps stale
      // classes left by older bundles.)
      export let _ttsHighlightedEl = null;

export function _ttsClearHighlight() {
        try {
          if (shared.followHlEl) {
            try { shared.followHlEl.classList.remove("dsh-tts-sentence-active"); } catch (e) {}
            shared.followHlEl = null;
          }
        } catch (e) {}
        if (_ttsHighlightedEl) {
          try {
            _ttsHighlightedEl.classList.remove("dsh-tts-sentence-active");
            _ttsHighlightedEl.classList.remove("dsh-tts-sentence-prev");
          } catch (e) {}
          _ttsHighlightedEl = null;
        }
        // Sweep any highlight class an older bundle may have left behind.
        try {
          const stale = document.querySelectorAll(".dsh-tts-sentence-active,.dsh-tts-sentence-prev");
          for (const el of stale) {
            try {
              el.classList.remove("dsh-tts-sentence-active");
              el.classList.remove("dsh-tts-sentence-prev");
            } catch (e) {}
          }
        } catch (e) {}
      }

export function _ttsFindScrollContainer() {
        try {
          const sels = [
            '[class*="conversation"]', '[class*="messages"]',
            '[class*="chat-scroll"]', '[class*="_scroll"]',
          ];
          for (const sel of sels) {
            const els = document.querySelectorAll(sel);
            for (const el of els) {
              const s = getComputedStyle(el);
              if (s.overflow === "auto" || s.overflow === "scroll" ||
                  s.overflowY === "auto" || s.overflowY === "scroll") {
                return el;
              }
            }
          }
        } catch (e) {}
        return null;
      }

      // Shows a small floating bar at the right edge, vertically centered, with a
      // pulsing dot, paragraph counter, and text preview. Fades in/out smoothly with
      // CSS transitions so it never feels jarring. Also tries to scroll the
      // conversation to keep the current reading paragraph visible.
      export function TtsReadingOverlay() {
        useI18n();
        useSharedForce();
        const speaking = shared.speaking;
        const readingIdx = shared.readingIndex;
        const cp = shared.chunkProgress;
        const visible = shared.showReadingOverlay && speaking && readingIdx != null && cp && cp.total >= 1;
        // Compact bar: progress counter lives in the tooltip (title), not in
        // the bar text, so the bar stays narrow and never covers the host UI.
        const tip = shared.paused ? t("mini.resume")
          : (t("mini.pause") + (cp && cp.total > 1 ? " · " + (readingIdx || 0) + "/" + cp.total : ""));

        // --- Scroll-follow v2: visibility-driven minimal scrolling ---
        // Design: docs/scroll-follow-v2.md. Block-index stepwise signal (no
        // intra-chunk interpolation — the old equal-slice timing estimate
        // drifted against variable-length chunks and snapped at boundaries);
        // whole-message anchor only; scroll only when the current block
        // leaves the viewport (block:"nearest"); user takeover latches off
        // with manual resume; reduced-motion respected. No polling loop:
        // evaluation runs per chunk-index change + on scroll/touch/viewport
        // events (the old 250ms full-DOM scan forced reflow at 4Hz).
        // NOTE: ttsFollow lives in apply scope (shared singleton) — do NOT
        // redeclare here, or speakText can't see it (0.6.3 ReferenceError).
        const ttsReducedMotion = () => {
          try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
        };
        // Which chunk is sounding (1-based). Stepwise: no fake glide inside
        // a chunk, so pause/playback-rate can never desync the position.
        const ttsBlockIdx = () => {
          const progress = shared.chunkProgress;
          if (!shared.speaking || !progress || !progress.total) return null;
          return Math.min(Math.max(shared.readingIndex || 1, 1), progress.total);
        };
        // Approximate text sounding at block idx (equal division). Used ONLY
        // to locate the paragraph for scroll/highlight — never for timing.
        // Server spans (P1-3) make this exact; until then, advisory mapping.
        const ttsBlockHead = (idx, total) => {
          const full = shared.currentText || "";
          if (!full || !total || total <= 0) return "";
          // Exact server spans when present (P1-3), equal-division fallback.
          const sp = shared.chunkSpans;
          let slice = "";
          if (Array.isArray(sp) && sp[idx - 1] && sp[idx - 1].length === 2 &&
              Number.isFinite(sp[idx - 1][0]) && Number.isFinite(sp[idx - 1][1])) {
            slice = full.slice(Math.max(0, sp[idx - 1][0]), Math.max(0, sp[idx - 1][1]));
          } else {
            slice = full.slice(Math.floor(full.length * (idx - 1) / total), Math.floor(full.length * idx / total));
          }
          return slice.replace(/\s+/g, " ").trim().slice(0, 30);
        };
        const ttsFollowTick = () => {
          const diag = window.__dshTtsFollowDiag || (window.__dshTtsFollowDiag = { calls: 0, last: "init", byReason: {} });
          const mark = (r) => {
            diag.calls++;
            diag.last = r;
            diag.byReason[r] = (diag.byReason[r] || 0) + 1;
          };
          if (!shared.showScrollFollow || !shared.speaking) { mark("off-or-idle"); return false; }
          // Latched off: the user took over — stay parked until they tap
          // "resume follow". No auto-recovery (the old 5s yield yanked the
          // view back mid-read, the #1 follow complaint).
          if (!ttsFollow.latched) { mark("latched-off"); return false; }
          if (ttsReducedMotion()) { mark("reduced-motion"); return false; }
          if (shared.paused) { mark("paused"); return false; } // paused: hold still, don't drift
          const idx = ttsBlockIdx();
          const total = (shared.chunkProgress && shared.chunkProgress.total) || 0;
          if (idx == null || !total) { mark("no-ratio"); return false; }
          diag.idx = idx;
          try {
            const scrollEl = _ttsFindScrollContainer();
            if (!scrollEl) { mark("no-container"); return false; }

            // Prefer the anchored message element (climbed from the read-aloud
            // button at click time). Whole-page text search is only a fallback
            // — it used to land on 24px fragments and scroll to wrong offsets.
            let msgEl = null;
            try {
              msgEl = shared.readingMsgEl ? shared.readingMsgEl.deref() : null;
              if (msgEl && !msgEl.isConnected) { msgEl = null; shared.readingMsgEl = null; }
            } catch (e) { msgEl = null; }
            if (!msgEl && shared.readingMsgKey) {
              // Re-locate by fingerprint: the anchored node was detached by a
              // host re-render. Search DIRECT children of the scroll container
              // only (message roots), skipping our own overlay nodes, matching
              // head text + approximate length. Cheap: children count is small.
              try {
                const key = shared.readingMsgKey;
                const kids = scrollEl.children;
                for (let i = 0; i < kids.length; i++) {
                  const el = kids[i];
                  if (!el || !el.classList) continue;
                  if (el.className && /dsh-tts/.test(String(el.className))) continue;
                  let t = "";
                  try { t = ((el.innerText || el.textContent) || "").trim().replace(/\s+/g, " "); } catch (e) {}
                  if (!t || t.length < 100) continue;
                  // Must have a real box: skip display:contents wrappers.
                  let h = 0;
                  try { h = el.getBoundingClientRect ? el.getBoundingClientRect().height : 0; } catch (e) {}
                  if (h < 60) continue;
                  if (key.head && t.slice(0, 40) === key.head &&
                      Math.abs(t.length - key.len) < Math.max(200, key.len * 0.3)) {
                    msgEl = el;
                    try { if (typeof WeakRef !== "undefined") shared.readingMsgEl = new WeakRef(el); } catch (e) {}
                    mark("relocated");
                    break;
                  }
                }
              } catch (e) {}
            }
            if (!msgEl) {
            // Find the message block being read. The needle tracks the LIVE
            // playback position (not the fixed text head): slice text around
            // ratio so long reads locate the current paragraph, not the first
            // one forever (that froze follow at the initial spot).
            const fullNeedle = shared.currentText || "";
            if (!fullNeedle) { mark("no-needle"); return false; }
            const ratio = total ? (idx - 1) / total : 0;
            const pos = Math.floor(fullNeedle.length * Math.min(0.99, Math.max(0, ratio)));
            const needle = fullNeedle.slice(Math.max(0, pos - 50), pos + 50);
            if (!needle) { mark("no-needle"); return false; }

            const sels = [
              "[class*='message']", "[class*='msg']", "[data-message-id]",
              "p", "article", "section",
            ];
            for (const sel of sels) {
              const els = scrollEl.querySelectorAll(sel);
              for (const el of els) {
                const t = (el.innerText || el.textContent || "").trim();
                if (t && t.length > 20 && t.includes(needle.slice(0, 30))) {
                  msgEl = el; break;
                }
              }
              if (msgEl) break;
            }
            if (!msgEl) {
              const walker = document.createTreeWalker(scrollEl, NodeFilter.SHOW_ELEMENT);
              let n;
              while ((n = walker.nextNode())) {
                try {
                  const t = (n.innerText || n.textContent || "").trim();
                  if (t && t.includes(needle.slice(0, 30))) { msgEl = n; break; }
                } catch (e) {}
              }
            }
            if (!msgEl) { mark("no-msgEl"); return false; }
              mark("fragile"); // paragraph fallback: usable for this tick only,
              // never cached as the anchor (caching it froze follow in §C).
            } else { mark("anchored"); }
            // Block locate + highlight happen below; the anchor itself is
            // never replaced by a paragraph hit (see "fragile" above).

            // Current block: the paragraph sounding now. Searched inside the
            // anchor by the block's head text; falls back to the anchor
            // itself (highlighting the whole message is still truthful).
            const containerRect = scrollEl.getBoundingClientRect();
            const head = ttsBlockHead(idx, total);
            let blockEl = msgEl;
            if (head && head.length >= 10 && msgEl.querySelectorAll) {
              try {
                const cands = msgEl.querySelectorAll("p,li,div,section,blockquote,pre,td");
                for (const c of cands) {
                  if (c === msgEl) continue;
                  try {
                    if (c.querySelector && c.querySelector("p,li,div,section,blockquote,pre,td")) continue; // leaf-ish only
                  } catch (e) {}
                  let t = "";
                  try { t = (c.textContent || "").trim().replace(/\s+/g, " "); } catch (e) {}
                  if (t && t.length > 10 && t.includes(head.slice(0, 20))) { blockEl = c; break; }
                }
              } catch (e) {}
            }
            // Absurd-target guard: no box at all, or nowhere near the viewport.
            let bRect = null;
            try { bRect = blockEl.getBoundingClientRect(); } catch (e) {}
            if (!bRect || !(bRect.height > 0) ||
                bRect.bottom < containerRect.top - containerRect.height * 3 ||
                bRect.top > containerRect.bottom + containerRect.height * 3) {
              mark("bad-target");
              diag.guard = {
                h: bRect ? Math.round(bRect.height) : -1,
                contH: Math.round(containerRect.height),
                tag: (blockEl.tagName || "?") + "." + String(blockEl.className || "").slice(0, 60),
              };
              return false;
            }
            // Block highlight (the visual anchor follow was missing): move it
            // as chunks advance. Whole-message fallback still truthful.
            try {
              const prev = shared.followHlEl;
              if (prev && prev !== blockEl) {
                try { prev.classList.remove("dsh-tts-sentence-active"); } catch (e) {}
              }
              if (blockEl.classList) {
                try { blockEl.classList.add("dsh-tts-sentence-active"); } catch (e) {}
                shared.followHlEl = blockEl;
              }
            } catch (e) {}
            // First tick of a click-initiated read: centre once for instant
            // feedback. (readingCenterOnce is only ever set for manual reads;
            // auto-read never yanks the view.)
            if (shared.readingCenterOnce) {
              shared.readingCenterOnce = false;
              let msgTop0 = 0;
              let msgH0 = 0;
              try {
                const msgRect0 = msgEl.getBoundingClientRect();
                msgTop0 = msgRect0.top - containerRect.top + scrollEl.scrollTop;
                msgH0 = msgRect0.height;
              } catch (e) {}
              ttsFollow.selfUntil = Date.now() + 300;
              try {
                scrollEl.scrollTo({ top: Math.max(0, msgTop0 + msgH0 / 2 - containerRect.height / 2), behavior: "auto" });
              } catch (e) {}
              mark("centred");
              return true;
            }
            // Minimal scroll: fully visible (24px grace) → touch nothing.
            // Otherwise scrollIntoView nearest = smallest move that reveals it.
            // (Reduced-motion users never reach here: gated above.)
            const pad = 24;
            if (bRect.top >= containerRect.top + pad && bRect.bottom <= containerRect.bottom - pad) {
              mark("in-view");
              return true;
            }
            ttsFollow.selfUntil = Date.now() + 600;
            try {
              blockEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
            } catch (e) {}
            mark("nearest-scrolled");
            return true;
          } catch (e) { mark("threw:" + String((e && e.message) || e).slice(0, 60)); return false; }
        };
        // Stepwise evaluation: only chunk-index changes can move the target
        // (no intra-chunk glide), so no polling loop is needed.
        React.useEffect(() => {
          ttsFollowTick();
        }, [speaking, readingIdx, cp && cp.index, shared.showScrollFollow]);
        // Takeover detection (event-driven, no polling):
        // - wheel with delta / touchmove gesture / pointer drag with buttons
        //   = confirmed user intent → latch off (stays off until the resume
        //   pill). Host autoscroll during streaming emits none of these, so
        //   live-growing replies no longer freeze follow.
        // - our own smooth scrollIntoView is fenced by selfUntil (cleared
        //   early by scrollend, 600ms fallback) so it never latches us off;
        //   momentum tails after a user flick land post-latch (no-op).
        // - visualViewport resize (mobile URL bar) re-evaluates geometry.
        React.useEffect(() => {
          if (!speaking || !shared.showScrollFollow) return undefined;
          const scrollEl = _ttsFindScrollContainer() ||
            (typeof document !== "undefined" && document.scrollingElement) || null;
          const isSelf = () => Date.now() < ttsFollow.selfUntil;
          const latchOff = () => {
            if (ttsFollow.latched) {
              ttsFollow.latched = false;
              try { notify(); } catch (e) {}
            }
          };
          const onWheel = (e) => {
            if (isSelf()) return;
            try {
              if ((e.deltaY || e.deltaX) !== 0) latchOff();
            } catch (err) {}
          };
          const onTouchStart = () => { ttsFollow.touchActive = true; };
          const onTouchMove = () => { if (!isSelf()) latchOff(); };
          const onTouchEnd = () => { ttsFollow.touchActive = false; };
          const onPointerMove = (e) => {
            if (isSelf()) return;
            try { if (e.buttons && e.buttons !== 0) latchOff(); } catch (err) {}
          };
          const onScrollEnd = () => { ttsFollow.selfUntil = 0; };
          const onViewResize = () => { ttsFollowTick(); };
          const regs = [];
          const listen = (target, type, fn) => {
            try {
              if (target) { target.addEventListener(type, fn, { passive: true }); regs.push([target, type, fn]); }
            } catch (e) {}
          };
          listen(scrollEl, "wheel", onWheel);
          listen(scrollEl, "touchstart", onTouchStart);
          listen(scrollEl, "touchmove", onTouchMove);
          listen(scrollEl, "touchend", onTouchEnd);
          listen(scrollEl, "pointermove", onPointerMove);
          listen(scrollEl, "scrollend", onScrollEnd);
          try {
            if (window.visualViewport) {
              window.visualViewport.addEventListener("resize", onViewResize);
              regs.push([window.visualViewport, "resize", onViewResize]);
            }
          } catch (e) {}
          return () => {
            for (const r of regs) {
              try { r[0].removeEventListener(r[1], r[2]); } catch (e) {}
            }
          };
        }, [speaking, shared.showScrollFollow]);

        // --- Sweep stale highlight classes (from older bundles) when idle ---
        React.useEffect(() => {
          if (!speaking) {
            const timer = setTimeout(_ttsClearHighlight, 350);
            return () => clearTimeout(timer);
          }
        }, [speaking]);

        // Click handler: toggle play/pause
        const onBarClick = (e) => {
          if (e) {
            try { if (typeof e.stopPropagation === "function") e.stopPropagation(); } catch (err) {}
            try { if (typeof e.preventDefault === "function") e.preventDefault(); } catch (err) {}
          }
          if (shared.speaking) togglePause();
        };

        return <div className="dsh-tts-reading-overlay" data-visible={visible || undefined}><div className="dsh-tts-reading-bar" data-paused={shared.paused || undefined} onClick={onBarClick} title={tip}><span className="dsh-tts-reading-dot" /><span className="dsh-tts-reading-label">{shared.paused ? t("overlay.paused") : t("overlay.reading")}</span></div>{shared.showScrollFollow && speaking && !ttsFollow.latched && !ttsReducedMotion()
            ? <button className="dsh-tts-follow-pill" title={t("follow.resume")} onClick={(e) => {
                  if (e) { try { if (typeof e.stopPropagation === "function") e.stopPropagation(); } catch (err) {} }
                  ttsFollow.latched = true;
                  try { ttsFollowTick(); } catch (err) {}
                  try { notify(); } catch (err) {}
                }}>{t("follow.resume")}</button>
            : null}</div>;
      }

export function mount(): void {
  slots.inject("shell.overlay", () =>
          slots.register(
            { name: "shell.overlay", key: "tts-reading-overlay", id: "tts-reading-overlay", order: 1003 },
            TtsReadingOverlay,
          ),
        );
}

