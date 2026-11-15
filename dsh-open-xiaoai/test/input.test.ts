import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Store, defaults } from '../src/store.js';
import { InputService } from '../src/input.js';
import { recognition } from '../src/protocol.js';
import { migrate } from '../src/migrate.js';
import type { Agent, HostContext, Settings } from '../src/types.js';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'open-xiaoai-input-')); directories.push(directory);
  const settings: Settings = { ...defaults(), enabled: true, takeover: true, peerAddress: '127.0.0.1', advertiseHost: 'localhost', targetSession: 'session-a' };
  const store = new Store(directory, settings); await store.settings();
  const messages: { session: string; message: any }[] = [];
  const agents = new Map<string, Agent>(['session-a', 'session-b'].map(id => [id, { session: { id }, status: 'idle', followup(message) { messages.push({ session: id, message }); } }]));
  const ctx: Pick<HostContext, 'sessionController'> = { sessionController: { async resolveAgent(id) { return agents.has(id) ? { agent: agents.get(id) } : { error: { code: 'not-found' } }; } } };
  const input = new InputService(ctx, store, () => settings, value => value);
  let interruptions = 0;
  const controller = new AbortController(), connection = { signal: controller.signal, async interrupt() { interruptions++; } };
  return { directory, settings, store, agents, messages, ctx, input, connection, controller, interruptions: () => interruptions };
}
function event(id: string, text = 'fixture voice input') { return { id: hash(id), text }; }

test('only complete native recognition is accepted; dialog identifiers are hashed and text remains literal user content', () => {
  const native = { header: { namespace: 'SpeechRecognizer', name: 'RecognizeResult', dialog_id: 'private-dialog' }, payload: { is_final: true, results: [{ text: '  fixture  ' }] } };
  const wrap = (value: unknown) => ({ event: 'instruction', data: { NewLine: JSON.stringify(value) } });
  expect(recognition(wrap(native))).toEqual({ id: hash('private-dialog'), text: 'fixture' });
  for (const invalid of [null, {}, { event: 'instruction', data: { NewLine: 'not JSON' } }, wrap({ ...native, payload: { ...native.payload, is_final: false } }), wrap({ ...native, payload: { is_final: true, results: [{ text: 'a'.repeat(4001) }] } }), wrap({ ...native, header: { ...native.header, dialog_id: '', id: '' } })]) expect(recognition(invalid)).toBeNull();
});

test('new recognition follows the selected session, keeps a captured destination, and deduplicates after a restart or target change', async () => {
  const f = await fixture();
  const connection = { ...f.connection, async interrupt() { f.settings.targetSession = 'session-b'; await f.connection.interrupt(); } };
  await f.input.accept(event('first', 'literal user request'), connection);
  expect(f.messages[0]).toMatchObject({ session: 'session-a', message: { content: [{ type: 'text', text: 'literal user request' }], source: { kind: 'user', rpcId: `open-xiaoai-${hash('first')}` } } });
  await f.input.accept(event('second'), f.connection);
  expect(f.messages[1].session).toBe('session-b');
  const restarted = new InputService(f.ctx, new Store(f.directory), () => f.settings, value => value);
  await restarted.accept(event('first'), f.connection);
  expect(f.messages.length).toBe(2); expect(f.interruptions()).toBe(2);
  expect((await f.store.receipts()).map(row => [row.sessionId, row.status])).toEqual([['session-a', 'delivered'], ['session-b', 'delivered']]);
  expect((await stat(join(f.directory, 'receipts.json'))).mode & 0o777).toBe(0o600);
  expect(await readFile(join(f.directory, 'receipts.json'), 'utf8')).not.toContain('literal user request');
});

test('target failure, busy sessions, interruption failure and disconnect never inject or fall back; retries remain claimed', async () => {
  for (const failure of ['missing', 'busy', 'interrupt', 'disconnect', 'disabled-during-handoff', 'off-then-on', 'disposed'] as const) {
    const f = await fixture();
    if (failure === 'missing') f.agents.delete('session-a');
    if (failure === 'busy') f.agents.get('session-a')!.status = 'running';
    if (failure === 'disposed') f.input.dispose();
    await f.input.accept(event(failure), { ...f.connection, async interrupt() {
      if (failure === 'interrupt') throw new Error('fixture RPC failure');
      if (failure === 'disconnect') f.controller.abort();
      if (failure === 'disabled-during-handoff') f.settings.takeover = false;
      if (failure === 'off-then-on') { f.input.pause(); f.settings.takeover = true; }
    } });
    expect(f.messages).toEqual([]);
    if (failure !== 'disposed') {
      expect((await f.store.receipts()).length).toBe(1);
      f.settings.takeover = true; f.agents.set('session-a', { session: { id: 'session-a' }, status: 'idle', followup(message) { f.messages.push({ session: 'session-a', message }); } });
      await f.input.accept(event(failure), f.connection);
      expect(f.messages).toEqual([]);
    }
  }
});

test('concurrent and uncertain deliveries do not replay physical user requests', async () => {
  const f = await fixture(); let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const started = f.input.accept(event('active'), { ...f.connection, async interrupt() { await pending; } });
  await f.input.accept(event('busy-event'), f.connection);
  release(); await started;
  await f.input.accept(event('busy-event'), f.connection);
  expect(f.messages.length).toBe(1);
  expect((await f.store.receipts()).find(row => row.id === hash('busy-event'))?.status).toBe('skipped');
  f.agents.get('session-a')!.followup = message => { f.messages.push({ session: 'session-a', message }); throw new Error('Uncertain native enqueue'); };
  await f.input.accept(event('uncertain'), f.connection);
  await f.input.accept(event('uncertain'), f.connection);
  expect(f.messages.length).toBe(2);
});

test('settings persist per profile, reject implicit takeover/secret changes, and fail closed on damaged deduplication', async () => {
  const f = await fixture();
  const other = new Store(join(f.directory, 'other-profile'));
  expect((await other.settings()).enabled).toBe(false);
  expect((await other.settings()).token).not.toBe(f.settings.token);
  await expect(other.update({ takeover: true })).rejects.toThrow();
  await expect(other.update({ token: f.settings.token } as any)).rejects.toThrow();
  await f.store.update({ targetSession: 'session-b' });
  expect((await new Store(f.directory).settings()).targetSession).toBe('session-b');
  await writeFile(join(f.directory, 'receipts.json'), '{broken');
  await f.input.accept(event('unsafe-store'), f.connection);
  expect(f.messages).toEqual([]); expect(f.interruptions()).toBe(0);
});

test('one-time legacy migration retains the client URL and prior claims without enabling takeover or overwriting user settings', async () => {
  const f = await fixture(), legacy = join(f.directory, 'legacy'), profile = join(f.directory, 'new-profile');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(legacy));
  const original = { peer_ip: '192.168.1.123', server_host: '192.168.1.110', port: 4399, token: f.settings.token, takeover: true };
  await writeFile(join(legacy, 'bridge.json'), JSON.stringify(original));
  const db = new DatabaseSync(join(legacy, 'events.sqlite'));
  db.exec('CREATE TABLE seen (identity TEXT PRIMARY KEY, created REAL NOT NULL)');
  db.prepare('INSERT INTO seen VALUES (?,?)').run(hash('old-dialog'), 1234); db.close();
  expect(await migrate(legacy, profile)).toEqual({ imported: true, deduplicatedEvents: 1 });
  const store = new Store(join(profile, 'data/plutocrown-open-xiaoai'));
  const settings = await store.settings();
  expect(settings).toMatchObject({ enabled: true, takeover: false, targetSession: '', token: original.token, peerAddress: original.peer_ip, advertiseHost: original.server_host, port: original.port });
  expect(await store.claim(hash('old-dialog'), 'session-a')).toBe(false);
  await store.update({ advertiseHost: 'my-dsh.local' });
  expect(await migrate(legacy, profile)).toEqual({ imported: false, deduplicatedEvents: 0 });
  expect((await store.settings()).advertiseHost).toBe('my-dsh.local');
  expect(JSON.parse(await readFile(join(legacy, 'bridge.json'), 'utf8'))).toEqual(original);
});
