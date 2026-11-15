// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts

      // ---------- paragraph splitting (for scroll-center tracking) ----------
      // Split text into paragraph-level segments matching how the TTS server
      // chunks text.  The server typically splits on paragraph boundaries
      // (double newlines, single newlines, or natural breaks).  We split by
      // the same boundaries so each array element maps 1:1 to a server chunk.
      export function splitParagraphs(text) {
        if (!text) return [];
        const raw = String(text);
        // Split on paragraph breaks: double newline, or single newline that
        // follows sentence-ending punctuation (common in markdown).
        const parts = raw.split(/\n\s*\n|\n(?=[^\n]{4,})/);
        const out = [];
        for (let i = 0; i < parts.length; i++) {
          const s = parts[i].trim();
          if (s) out.push(s);
        }
        return out.length ? out : [text];
      }
