import { connect } from './session.js';

interface SessionList {
  items: { id?: string; sessionId?: string }[];
}
interface SessionState {
  running: boolean;
  active: boolean;
}

const { call } = await connect();
const list = await call<SessionList>('session/list', { _request: {} });
let running = 0,
  active = 0,
  failed = 0;
for (const item of list.items) {
  const sessionId = item.id ?? item.sessionId;
  if (!sessionId) {
    failed++;
    continue;
  }
  try {
    const state = await call<SessionState>('session/state', {
      request: { sessionId },
    });
    running += Number(state.running);
    active += Number(state.active);
  } catch {
    failed++;
  }
}
console.log(
  JSON.stringify({ listed: list.items.length, running, active, failed }),
);
if (running || failed) process.exitCode = 2;
