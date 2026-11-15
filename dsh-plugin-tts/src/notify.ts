// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts

// ---------------------------------------------------------------------------
// Agent-event voice alerts (approval reminders).
// Approval requests/decisions are session events on the `session/event`
// firehose ('approval/asked' / 'approval/decided' in SessionEventMap —
// dsh-user-approval). The plugin Host subscribes via the sandbox-exposed
// `ctx.on`, buffers a small queue, and the client polls it incrementally
// (GET /dsh-tts-api/notify?s=N) to read the alert aloud. Dedup by (type, id)
// so a request is never announced twice, while its paired decision still is.
// ---------------------------------------------------------------------------
export const notifyState = {
  queue: [], // [{ seq, kind: 'approval'|'approval-decided', id, toolName, reason, outcome }]
  seen: new Set(), // per-(type,id) keys already ingested (dedup)
  seq: 0,
  cap: 20,
  seenCap: 200,
};

export function truncateForSpeech(s, max) {
  const t = String(s == null ? '' : s).trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/** Ingest one session event into the notification queue (pure, testable). */
export function ingestSessionEvent(event) {
  if (!event || typeof event !== 'object') return;
  const type = String(event.type || '');
  if (type !== 'approval/asked' && type !== 'approval/decided') return;
  // Real SessionEvent shape: { type, seq, time, data: {...} } — the payload
  // (id/toolName/reason/outcome) lives under `data`; fall back to the top
  // level so flat test fixtures keep working.
  const d = event.data && typeof event.data === 'object' ? event.data : event;
  const id = String(d.id || '');
  // An approval request and its decision are PAIRED by the same id, so dedup
  // per (type, id), not per id — both deserve an announcement.
  const seenKey = type + ':' + id;
  if (!id || notifyState.seen.has(seenKey)) return;
  notifyState.seen.add(seenKey);
  if (type === 'approval/asked') {
    notifyState.queue.push({
      seq: ++notifyState.seq,
      kind: 'approval',
      id,
      toolName: truncateForSpeech(d.toolName, 40),
      reason: truncateForSpeech(d.reason, 80),
    });
  } else {
    // dsh-user-approval outcome vocabulary: allowed-once | rejected |
    // cancelled | unavailable — collapsed to granted/rejected/settled for the
    // localized client announcements.
    const outcome = String(d.outcome || '');
    notifyState.queue.push({
      seq: ++notifyState.seq,
      kind: 'approval-decided',
      id,
      outcome:
        outcome === 'allowed-once' || outcome === 'granted'
          ? 'granted'
          : outcome === 'rejected'
            ? 'rejected'
            : 'settled',
    });
  }
  if (notifyState.seen.size > notifyState.seenCap) notifyState.seen.clear(); // coarse reset; client also dedups by seq
  while (notifyState.queue.length > notifyState.cap) notifyState.queue.shift();
}
