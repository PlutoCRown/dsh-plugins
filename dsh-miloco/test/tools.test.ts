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
      eventMappings: [],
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

test('task summary and rule logs use read-only endpoints and strip nested actions and credentials', async () => {
  const signal = new AbortController().signal;
  const calls: string[] = [];
  const service: MilocoService = {
    directory: 'fixture',
    settings: async () => ({
      home: 'fixture',
      readOnly: true,
      pushEnabled: false,
      eventMappings: [],
      targetSession: '',
      pushToken: '',
    }),
    automation: async () => {
      throw new Error('Unexpected automation write');
    },
    request: async (method, path, body, requestSignal) => {
      expect(method).toBe('GET');
      expect(body).toBeUndefined();
      expect(requestSignal).toBe(signal);
      calls.push(path);
      if (path.startsWith('/api/tasks/'))
        return [
          {
            task_id: 't',
            description: 'Presence',
            status: 'paused',
            actions: { private: 'secret' },
            rule_briefs: [
              {
                rule_id: 'r',
                query: 'occupancy = 1',
                actions_desc: ['secret'],
              },
            ],
          },
        ];
      return {
        total_items: '2',
        rule_logs: [
          {
            rule_id: 'r',
            rule_name: 'Radar',
            rule_query: 'occupancy = 1',
            kind: 'RULE_TRIGGER_SUCCESS',
            timestamp: '1704067200000',
            execute_result: { event: 'EXITED', action_results: ['secret'] },
          },
        ],
      };
    },
  };
  const cli = createTools(service).find((tool) => tool.name === 'miloco_cli')!;
  const read = (...args: string[]) => cli.execute({ args }, { signal });
  const tasks = await read('task', 'list');
  expect(tasks).not.toContain('secret');
  expect(JSON.parse(tasks)[0].status).toBe('paused');
  const logs = await read(
    'rule',
    'logs',
    '--rule',
    'r',
    '--since',
    '7d',
    '--limit',
    '1',
  );
  expect(logs).not.toContain('secret');
  const page = JSON.parse(logs);
  expect(page.total_items).toBe(2);
  expect(page.rule_logs[0].event).toBe('EXITED');
  await read('rule', 'logs', '--before', page.rule_logs[0].time);
  expect(calls).toEqual([
    '/api/tasks/summary?window=day',
    '/api/rules/r/logs?limit=1&since=7d',
    '/api/rules/logs?limit=50&before=2024-01-01T00%3A00%3A00.000Z',
  ]);
  calls.length = 0;
  for (const args of [
    ['task', 'create'],
    ['task', 'disable', 't'],
    ['task', 'list', '--delete'],
    ['rule', 'create'],
    ['rule', 'logs', '--rule', '../devices'],
    ['rule', 'logs', '--limit', '501'],
    ['rule', 'logs', '--limit', '2', '--limit', '3'],
    ['rule', 'logs', '--before', 'abc'],
    ['rule', 'logs', '--since', '24h', '--after', '2024-01-01T00:00:00Z'],
  ])
    await expect(read(...args)).rejects.toThrow();
  expect(calls).toEqual([]);
  service.request = async () => ({
    total_items: 10,
    rule_logs: [{ timestamp: 'bad' }],
  });
  await expect(read('rule', 'logs')).rejects.toThrow();
});
