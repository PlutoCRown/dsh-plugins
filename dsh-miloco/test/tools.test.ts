import { expect, test } from 'bun:test';
import { createTools } from '../src/tools.js';
import type { MilocoService } from '../src/types.js';

// No command reaches a backend in these tests.
function fixture() {
  const calls: unknown[] = [];
  const service: MilocoService = {
    directory: 'fixture',
    settings: async () => ({
      home: 'fixture',
      readOnly: true,
      pushEnabled: false,
      targetSession: '',
      pushToken: 'fixture',
    }),
    request: async () => {
      throw new Error('Unexpected device request');
    },
    automation: async (args) => {
      calls.push(args);
      return { status: 'dry_run' };
    },
  };
  return {
    calls,
    tool: createTools(service).find(
      (tool) => tool.name === 'mihome_automation',
    )!,
  };
}

test('automation input is parsed before read-only permissions are checked; malformed commands never reach a service', async () => {
  const f = fixture(),
    execution = { signal: new AbortController().signal };
  for (const command of [['ensure-lamp-condition'], {}, 'unknown']) {
    await expect(
      f.tool.execute(
        { command, scene_id: 'scene', lamp_did: 'lamp' },
        execution,
      ),
    ).rejects.toThrow();
  }
  await expect(
    f.tool.execute(
      {
        command: 'ensure-lamp-condition',
        scene_id: 'scene',
        lamp_did: 'lamp',
      },
      execution,
    ),
  ).rejects.toThrow();
  expect(f.calls).toEqual([]);
  await f.tool.execute(
    {
      command: 'ensure-lamp-condition',
      scene_id: 'scene',
      lamp_did: 'lamp',
      dry_run: true,
    },
    execution,
  );
  expect(f.calls).toEqual([
    {
      command: 'ensure-lamp-condition',
      scene_id: 'scene',
      lamp_did: 'lamp',
      dry_run: true,
    },
  ]);
});
