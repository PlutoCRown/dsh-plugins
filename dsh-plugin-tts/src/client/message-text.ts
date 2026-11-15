// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts

      // ---------- robust message-text resolution ----------
      // The host's message shape has drifted across DSH versions (kind/type,
      // text/content/markdown, blocks/parts/content, messageId/id, nodes vs
      // messages). The read-aloud button used to accept exactly one shape
      // ({kind:"text",text} + kind==="assistant" + messageId), so any skew
      // left it with empty text -> permanently grey/disabled while the
      // settings preview (which bypasses session data) kept working.
      // These helpers accept every known shape plus a DOM fallback, so a
      // contract skew degrades to "still reads" instead of "dead button".
      export function getBlockText(b) {
        if (b == null) return "";
        if (typeof b === "string") return b;
        if (typeof b.text === "string" && b.text) return b.text;
        const keys = ["content", "markdown", "body", "value", "data"];
        for (const k of keys) {
          if (typeof b[k] === "string" && b[k]) return b[k];
        }
        return "";
      }

export function isTextBlock(b) {
        if (b == null || typeof b === "string") return true;
        const k = b.kind !== undefined ? b.kind : b.type;
        if (k === undefined) return true;
        const s = String(k).toLowerCase();
        return s === "text" || s === "markdown" || s === "paragraph" ||
          s === "code" || s === "textblock";
      }

export function extractText(input) {
        if (input == null) return "";
        if (typeof input === "string") return input;
        if (Array.isArray(input)) {
          let text = "";
          for (const b of input) {
            if (!isTextBlock(b)) continue;
            const t = getBlockText(b);
            if (t) text += (text ? "\n" : "") + t;
          }
          return text;
        }
        if (typeof input === "object") {
          const lists = ["blocks", "parts", "content", "items", "children"];
          for (const k of lists) {
            const v = input[k];
            if (Array.isArray(v)) {
              const t = extractText(v);
              if (t) return t;
            } else if (typeof v === "string" && v.trim()) {
              return v;
            }
          }
          const wraps = ["message", "data", "node", "entry"];
          for (const k of wraps) {
            const v = input[k];
            if (v && typeof v === "object") {
              const t = extractText(v);
              if (t) return t;
            }
          }
          return getBlockText(input);
        }
        return "";
      }

      // Candidate keys holding a node/message list inside a snapshot.
      // Real-host contract (from console probes): the canonical message list
      // is useTrajectory.eventNodes ([{kind,seq,messageId,time,turn,step,
      // blocks,usage}]), mirrored as useChat.legacy.nodes; useChat.nodes is
      // an internal store whose byKey sub-map holds the same nodes.
      export const NODE_LIST_KEYS = ["nodes", "messages", "items", "events", "entries", "turns", "eventNodes"];

export const SNAP_WRAP_KEYS = ["session", "data", "conversation", "trajectory", "chat"];

      // Object-map stores ({id: node}, the host's useChat.nodes shape):
      // return the values when they are all plain objects, else null.
      export function mapValues(obj) {
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
        const ks = Object.keys(obj);
        if (!ks.length || ks.length > 20000) return null;
        const vals = [];
        for (const k of ks) {
          const v = obj[k];
          if (!v || typeof v !== "object" || Array.isArray(v)) return null;
          vals.push(v);
        }
        return vals.length ? vals : null;
      }

      // One value -> node list: plain array, store-shape { byKey: {...} },
      // or object-map store (values ARE the nodes; id/text guards downstream
      // keep location-like maps harmless).
      export function nodesFromValue(v) {
        if (Array.isArray(v)) return v;
        if (v && typeof v === "object") {
          if (v.byKey && typeof v.byKey === "object") {
            const mv = mapValues(v.byKey);
            if (mv) return mv;
          }
          const mv = mapValues(v);
          if (mv) return mv;
        }
        return null;
      }

export function pickNodes(snap) {
        if (!snap) return null;
        if (Array.isArray(snap)) return snap;
        if (typeof snap !== "object") return null;
        for (const k of NODE_LIST_KEYS) {
          const r = nodesFromValue(snap[k]);
          if (r) return r;
        }
        for (const k of SNAP_WRAP_KEYS) {
          const v = snap[k];
          if (!v) continue;
          if (Array.isArray(v)) return v;
          if (typeof v === "object") {
            for (const k2 of NODE_LIST_KEYS) {
              const r = nodesFromValue(v[k2]);
              if (r) return r;
            }
          }
        }
        return null;
      }

      // Snapshot hooks exposed on slot props, in fixed call order. Real-host
      // logs show useSession carries only queue state (no nodes); the message
      // history lives behind one of the conversation hooks, so every present
      // hook is snapshotted and searched (order is stable per host).
      export const SNAP_HOOKS = ["useSession", "useConversation", "useChat",
        "useTrajectory", "useProjection", "useResource"];

      // Hooks eligible as the auto-read "newest message" source (content
      // hooks only; session-list/UI-state hooks would elect the wrong newest).
      // Canonical first: useTrajectory.eventNodes, then the useChat mirrors.
      export const AUTO_HOOKS = ["useTrajectory", "useChat", "useConversation",
        "useProjection", "useSession"];

export function collectSnaps(props) {
        const out = [];
        for (const name of SNAP_HOOKS) {
          const h = props && props[name];
          if (typeof h !== "function") continue;
          let s = null;
          try {
            s = h(sv => sv);
          } catch (e) { s = null; }
          out.push({ name: name, snap: s });
        }
        return out;
      }

export function findNodeInSnaps(snaps, wid) {
        if (!wid) return null;
        const match = n => n && String(nodeIdOf(n)) === String(wid);
        for (const entry of snaps) {
          const nodes = pickNodes(entry.snap);
          if (!nodes) continue;
          for (const n of nodes) {
            if (match(n)) return n;
            // one nested level (view objects carrying messages/nodes arrays)
            if (n && typeof n === "object") {
              for (const k of NODE_LIST_KEYS) {
                const inner = n[k];
                if (Array.isArray(inner)) {
                  for (const m of inner) {
                    if (match(m)) return m;
                  }
                }
              }
            }
          }
        }
        return null;
      }

      // A node trusted enough to elect a watch source: explicit assistant
      // role with text, or an id-bearing object with text. Untyped id-less
      // blobs (view metadata, contexts) must never become the watch source.
      export function isWatchCandidate(n) {
        if (!n || typeof n !== "object") return false;
        if (!extractText(n).trim()) return false;
        const role = n.kind !== undefined ? n.kind
          : (n.role !== undefined ? n.role : n.type);
        if (role !== undefined && role !== null) return isAssistantNode(n);
        return nodeIdOf(n) !== null;
      }

      // First content list (in AUTO_HOOKS priority) holding a trusted
      // assistant node with real text — the auto-read watch source.
      export function pickAutoList(snaps) {
        for (const name of AUTO_HOOKS) {
          for (const entry of snaps) {
            if (entry.name !== name) continue;
            const nodes = pickNodes(entry.snap);
            if (!nodes || !nodes.length) continue;
            let hasText = false;
            for (const n of nodes) {
              if (isWatchCandidate(n)) {
                hasText = true;
                break;
              }
            }
            if (hasText) return { name: name, nodes: nodes };
          }
        }
        return null;
      }

export function isAssistantNode(n) {
        if (!n || typeof n !== "object") return false;
        const role = n.kind !== undefined ? n.kind
          : (n.role !== undefined ? n.role : n.type);
        if (role === undefined || role === null) return true;
        const s = String(role).toLowerCase();
        return s === "assistant" || s === "ai" || s === "model" ||
          s === "bot" || s === "agent" || s.indexOf("assistant") >= 0;
      }

export function nodeSeq(n) {
        const keys = ["seq", "order", "index", "idx", "createdAt", "ts"];
        for (const k of keys) {
          const v = n[k];
          if (typeof v === "number" && isFinite(v)) return v;
        }
        return null;
      }

      // Explicit user-side nodes only (strict: untyped objects do NOT count,
      // so location/call records can never latch liveness by accident).
      export function isUserNode(n) {
        if (!n || typeof n !== "object") return false;
        const role = n.kind !== undefined ? n.kind
          : (n.role !== undefined ? n.role : n.type);
        if (role === undefined || role === null) return false;
        const s = String(role).toLowerCase();
        return s === "user" || s === "human" || s === "member" ||
          s.indexOf("user") >= 0;
      }

      // Agent visibly working in this snapshot: running flag, queued work, or
      // a streaming partial. (Past `requests` are history, NOT activity.)
      export function snapActive(s) {
        if (!s || typeof s !== "object") return false;
        if (s.running === true) return true;
        const queues = ["queue", "pendingSubmissions", "runningCalls"];
        for (const k of queues) {
          if (Array.isArray(s[k]) && s[k].length) return true;
        }
        if (s.partial !== undefined && s.partial !== null) return true;
        return false;
      }

export function idStr(v) {
        if (typeof v === "string" && v) return v;
        if (typeof v === "number" && isFinite(v)) return String(v);
        return null;
      }

export function nodeIdOf(n) {
        if (!n || typeof n !== "object") return null;
        const keys = ["messageId", "id", "nodeId", "key"];
        for (const k of keys) {
          const s = idStr(n[k]);
          if (s) return s;
        }
        return null;
      }

export function wantedIdOf(props) {
        if (!props || typeof props !== "object") return null;
        const keys = ["messageId", "id", "nodeId", "messageID", "key"];
        for (const k of keys) {
          const s = idStr(props[k]);
          if (s) return s;
        }
        return null;
      }

      // Resolve the readable text for a message-action slot from every known
      // prop/snapshot shape. `snaps` is the collectSnaps() array (searched
      // across all hooks by id); the legacy props.session object is covered
      // too. Returns "" when nothing matches (the caller then tries the DOM
      // fallback before giving up).
      export function resolveMessageText(props, snaps) {
        props = props || {};
        const direct = ["text", "content", "markdown", "body", "messageText"];
        for (const k of direct) {
          const v = props[k];
          if (typeof v === "string" && v.trim()) return v;
        }
        const wraps = ["node", "message", "entry", "item", "data"];
        for (const k of wraps) {
          const v = props[k];
          if (v && (typeof v === "object" || typeof v === "string")) {
            const t = extractText(v);
            if (t && t.trim()) return t;
          }
        }
        const wid = wantedIdOf(props);
        if (wid) {
          const found = Array.isArray(snaps)
            ? findNodeInSnaps(snaps, wid)
            : null;
          if (found) {
            const t = extractText(found);
            if (t) return t;
          }
          const legacy = pickNodes(props.session);
          if (legacy) {
            for (const n of legacy) {
              if (n && String(nodeIdOf(n)) === String(wid)) {
                const t = extractText(n);
                if (t) return t;
              }
            }
          }
          return "";
        }
        return "";
      }

      // Last-resort fallback: read the visible message text out of the DOM
      // next to our own action button. The ref sits on our own .dsh-tts-mini
      // div whose parent is just the actions row (empty once our buttons are
      // stripped), so climb several ancestors: the first ancestor carrying
      // substantial text after stripping chrome is the message bubble. Never
      // matches on data-* attributes alone, so host DOM renames cannot break
      // it again.
      export const DOM_CHROME_SEL =
        "button,input,textarea,select,script,style," +
        ".dsh-tts-mini,.dsh-tts-action";

      // Stripped text per ancestor level (bottom-up), used by the picker
      // below and by __dshTtsDebug.dump() for bug reports.
      export function domLevelsFor(el) {
        const out = [];
        try {
          if (!el) return out;
          let cur = null;
          try {
            cur = el.parentElement || null;
          } catch (e) { cur = null; }
          for (let depth = 0; depth < 7 && cur; depth++) {
            let t = "";
            try {
              const clone = cur.cloneNode(true);
              let kill = [];
              try {
                kill = clone.querySelectorAll
                  ? clone.querySelectorAll(DOM_CHROME_SEL)
                  : [];
              } catch (e) { kill = []; }
              for (const b of kill) {
                try { b.remove(); } catch (e) {}
              }
              t = ((clone.innerText || clone.textContent) || "").trim();
            } catch (e) { t = ""; }
            out.push({ depth: depth, len: t.length, preview: t.slice(0, 60), text: t });
            try {
              cur = cur.parentElement || null;
            } catch (e) { cur = null; }
          }
        } catch (e) {}
        return out;
      }

export function domTextForEl(el) {
        try {
          const levels = domLevelsFor(el);
          // Tier 1: the message bubble is the nearest ancestor holding a
          // real sentence; timestamps/crumbs on the actions row stay below it.
          for (const l of levels) {
            if (l.text.replace(/[\s\u200b]+/g, "").length >= 20) {
              return l.text.length > 20000 ? l.text.slice(0, 20000) : l.text;
            }
          }
          // Tier 2: short message — longest text among the nearest levels.
          let best = null;
          for (const l of levels) {
            if (l.depth > 3) break;
            if (l.text.replace(/[\s\u200b]+/g, "").length >= 2 &&
                (!best || l.text.length > best.text.length)) best = l;
          }
          if (best) return best.text;
          return "";
        } catch (e) { return ""; }
      }

      // Mount diagnostics: which prop keys the host passed per slot, plus the
      // session-snapshot shape (top-level keys + node count + first-node keys;
      // never message text). Logged when the key set changes and exposed via
      // window.__dshTtsDebug for one-command bug reports.
      export const loggedSlotKeys = {} as Record<string, any>;

      // One level deeper than key names (still PII-free: types, counts and
      // key names only, plus the first text-bearing node's text LENGTH so we
      // can confirm extraction works without seeing content).
      export function describeVal(v) {
        try {
          if (v == null) return "null";
          if (Array.isArray(v)) {
            const e0 = v[0];
            let et = "empty";
            if (e0 != null) {
              et = Array.isArray(e0) ? "arr" : typeof e0;
              if (et === "object" && e0) {
                et = "obj{" + Object.keys(e0).slice(0, 8).join("+") + "}";
              }
            }
            return "arr[" + v.length + "]<" + et + ">";
          }
          if (typeof v === "object") {
            const ks = Object.keys(v);
            const first = v[ks[0]];
            const fv = first && typeof first === "object" && !Array.isArray(first)
              ? "val{" + Object.keys(first).slice(0, 8).join("+") + "}"
              : (Array.isArray(first) ? "valArr[" + first.length + "]" : typeof first);
            return "obj#" + ks.length + "{" + ks.slice(0, 8).join("+") + "}/" + fv;
          }
          return typeof v;
        } catch (e) { return "?"; }
      }

export function describeSnap(snap) {
        try {
          if (!snap) return "none";
          if (Array.isArray(snap)) return "array[" + snap.length + "]";
          const keys = Object.keys(snap);
          const deep = keys.slice(0, 10).map(k => k + "=" + describeVal(snap[k])).join(" ");
          const nodes = pickNodes(snap);
          let head = "";
          if (nodes && nodes.length) {
            const n0 = nodes[0];
            head = " firstNode:" + (n0 && typeof n0 === "object"
              ? Object.keys(n0).slice(0, 12).join("+")
              : typeof n0);
            for (const n of nodes) {
              if (n && typeof n === "object") {
                const len = extractText(n).replace(/\s+/g, "").length;
                if (len > 0) {
                  head += " firstTextLen:" + len;
                  break;
                }
              }
            }
          }
          let st = "";
          try {
            if (typeof snap.running === "boolean") st += " run:" + snap.running;
            const qks = ["queue", "pendingSubmissions", "runningCalls"];
            for (const qk of qks) {
              if (Array.isArray(snap[qk])) st += " " + qk + ":" + snap[qk].length;
            }
            if (snap.partial !== undefined && snap.partial !== null) st += " partial:1";
          } catch (e) {}
          return "keys:" + keys.slice(0, 12).join("+") +
            " [" + deep + "] nodes:" + (nodes ? nodes.length : 0) + head + st;
        } catch (e) { return "?"; }
      }

export function describeSnaps(snaps) {
        if (!Array.isArray(snaps) || !snaps.length) return "no-snaps";
        return snaps.map(entry =>
          entry.name + "={" + describeSnap(entry.snap) + "}",
        ).join(" ");
      }

export function logSlotPropsOnce(slot, props, snaps) {
        try {
          const keys = props ? Object.keys(props).sort().join(",") : "";
          const shape = snaps !== undefined
            ? "|" + (Array.isArray(snaps) ? describeSnaps(snaps) : describeSnap(snaps))
            : "";
          const sig = keys + shape;
          if (loggedSlotKeys[slot] === sig) return;
          loggedSlotKeys[slot] = sig;
          console.info("[tts] slot: " + slot + " props: " + keys + shape);
        } catch (e) {}
      }
