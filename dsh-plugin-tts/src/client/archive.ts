// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { stopSpeaking } from './audio.js';
import { shared } from './state.js';


      // ---------- archived-session guard ----------
      // Archiving a session removes it from the sidebar workspace list while
      // its conversation view may still be mounted. Without this guard the TTS
      // kept speaking for a session the user can no longer see or reach — the
      // "archived a reading session, the audio kept going" bug. Two halves:
      //  (1) remember the archived set (fed by the workspaces root hook),
      //  (2) stop the read when the session being read is in that set.
      // The set is a Set of strings; membership is the only question asked.
      export function isArchivedSession(sessionId) {
        if (!sessionId) return false;
        try {
          return shared.archivedSessionIds.has(String(sessionId));
        } catch (e) {
          return false;
        }
      }

      // Adopt the Host's current archive set. The Host's set is AUTHORITATIVE
      // (unarchive removes a member again), so it REPLACES ours rather than
      // only growing. Returns true when the session being read was archived
      // by this update (so the caller can announce it once).
      export function syncArchivedSessions(ids) {
        if (!Array.isArray(ids)) return false;
        const next = new Set();
        for (const id of ids) next.add(String(id));
        const readId = shared.readSessionId;
        // Only a NEW archive of the session being read stops the read. After
        // the stop, readSessionId is null, so a later sync never re-stops.
        const readArchived =
          shared.speaking && !!readId && next.has(String(readId)) &&
          !isArchivedSession(readId);
        shared.archivedSessionIds = next;
        if (readArchived) {
          stopSpeaking();
          return true;
        }
        return false;
      }

      // True when a NEW read may start for this session: a session that is
      // already archived must not be read (its text is no longer on screen).
      export function canReadSession(sessionId) {
        if (!sessionId) return true; // session-less read (preview/selection/alert)
        return !isArchivedSession(sessionId);
      }
