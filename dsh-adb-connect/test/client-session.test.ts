import { expect, test } from 'bun:test';
import { PairingSession } from '../src/client-session.js';

test('a missing DSH route, non-JSON response and later recovery are distinguished', async () => {
  let response = new Response('not found', { status: 404 });
  const pairing = new PairingSession(
    'test',
    {
      fetch: async () => response.clone(),
      setTimeout: () => 1,
      clearTimeout: () => {},
      now: Date.now,
      AbortController,
      URLSearchParams,
    },
    (key, detail) => [key, detail?.action, detail?.status].join(' '),
  );
  await pairing.refresh();
  expect(pairing.snapshot.error).toBe('routeMissing status 404');
  await expect(pairing.devices()).rejects.toThrow('routeMissing devices 404');
  response = new Response('unavailable', { status: 503 });
  await pairing.refresh();
  expect(pairing.snapshot.error).toBe('requestFailed status 503');
  response = new Response('<html/>');
  await pairing.refresh();
  expect(pairing.snapshot.error).toBe('invalidResponse status 200');
  response = Response.json({ error: 'denied' }, { status: 400 });
  await pairing.refresh();
  expect(pairing.snapshot.error).toBe('denied');
  response = Response.json({
    adb_available: true,
    adb_path: '/bin/adb',
    picker_available: false,
    message_mode: 'none',
    session: null,
    connection: null,
  });
  await pairing.refresh();
  expect(pairing.snapshot.error).toBe('');
  expect(pairing.snapshot.status?.message_mode).toBe('none');
  response = Response.json({
    adb_available: true,
    adb_path: '/bin/adb',
    picker_available: false,
    message_mode: 'inject',
    session: null,
    connection: null,
  });
  await pairing.action('settings', { message_mode: 'inject' });
  expect(pairing.snapshot.error).toBe('');
  expect(pairing.snapshot.status?.message_mode).toBe('inject');
  pairing.close();
});
