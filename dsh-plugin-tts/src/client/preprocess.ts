// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { shared } from './state.js';


      // ---------- user-defined preprocessing rules (issue #6) ----------
      // Guardrails: a frozen list keeps the panel scannable and bounds the
      // per-read regex work; per-rule try/catch means a broken pattern can
      // never take down a read (it's skipped instead).
      export const PREPROCESS_MAX_RULES = 20;

export const PREPROCESS_MAX_LEN = 500;

      // Compile a rule once per application pass. Flags are fixed ("g" =
      // replace every occurrence; deliberately no "u" so legacy patterns
      // with lone surrogates still run). Returns null for invalid patterns.
      export function compilePreprocessRule(rule) {
        if (!rule || typeof rule.pattern !== "string" || rule.pattern === "")
          return null;
        if (rule.pattern.length > PREPROCESS_MAX_LEN) return null;
        let re = null;
        try {
          re = new RegExp(rule.pattern, "g");
        } catch (e) {
          return null;
        }
        return re;
      }

export function applyPreprocess(text) {
        const rules = shared.preprocess;
        if (!Array.isArray(rules) || !rules.length) return text;
        let out = String(text);
        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          if (!rule || rule.enabled === false) continue;
          const re = compilePreprocessRule(rule);
          if (!re) continue;
          const rep =
            typeof rule.replace === "string" && rule.replace.length <= PREPROCESS_MAX_LEN
              ? rule.replace
              : "";
          try {
            out = out.replace(re, rep);
          } catch (e) {
            /* skip a rule that throws at runtime (e.g. bad $ group refs) */
          }
        }
        return out;
      }

export function plainText(text) {
        // opt-in: read raw Markdown symbols verbatim (for source-code reads).
        if (shared.rawMarkdown) {
          return applyPreprocess(
            String(text || "")
              .replace(/[ \t]+/g, " ")
              .replace(/\s*\n\s*/g, " ")
              .trim()
          );
        }
        return applyPreprocess(String(text || "")
          .replace(/```[\s\S]*?```/g, " ")
          .replace(/`([^`]*)`/g, "$1")
          .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
          .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
          .replace(/<[^>]+>/g, " ")
          .replace(/^#{1,6}\s+/gm, "")
          .replace(/^>\s?/gm, "")
          .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "")
          .replace(/^\s*[-*+]\s+/gm, "")
          .replace(/^\s*\d+\.\s+/gm, "")
          .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, " ")
          .replace(/\|/g, " ")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/\*([^*]+)\*/g, "$1")
          .replace(/__([^_]+)__/g, "$1")
          .replace(/~~([^~]+)~~/g, "$1")
          .replace(/[ \t]+/g, " ")
          .replace(/\s*\n\s*/g, " ")
          .trim()
        );
      }
