import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { apply, type HostContext, type HostServices } from '../src/index.js';
import { API_PATH, PRESET_MODULE, PROVIDER, SERVICE, STATE_DIR } from '../src/constants.js';
import type { policyFor } from '../src/modes.js';
import type { PluginRow } from '../src/rows.js';
import { StateStore } from '../src/state.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

const listingSchema = z.object({
  ok: z.literal(true),
  value: z.object({
    errors: z.record(z.string(), z.string()),
    modes: z.array(z.object({
      id: z.string(),
      hasSkillTool: z.boolean().nullable(),
      tokens: z.number().optional(),
    })),
    skills: z.array(z.object({
      name: z.string(),
      description: z.string().optional(),
      modes: z.record(z.string(), z.enum(['on', 'off', 'user', 'agent'])),
    })),
  }),
});
const savedSchema = z.object({
  ok: z.literal(true),
  value: z.object({ failed: z.string().optional() }),
});

const directTools = {
  get(name: string) { return name === 'skill' ? { name } : undefined; },
};

async function fixture(
  origin: 'file' | 'bundled' | 'virtual' = 'file',
  savedAgent = false,
  tools: object = directTools,
  inventory = false,
) {
  const directory = await mkdtemp(join(tmpdir(), 'skill-manager-api-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = directory;
  cleanup.push(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(directory, { recursive: true, force: true });
  });
  const skill = origin === 'bundled' ? 'office' : 'notes';
  const path = join(directory, 'SKILL.md');
  const text = `---\nname: ${skill}\ndescription: Take notes\n---\n\nBody\n`;
  await writeFile(path, text);
  const builtIn: PluginRow[] = [{ id: 'persona', name: 'persona' }];
  const configs = ['standard', 'minimal'].map((id) => ({ id, plugins: structuredClone(builtIn) }));
  const entries = configs.map((config) => ({ options: { name: PRESET_MODULE, config } }));
  const store = new StateStore(join(directory, STATE_DIR));
  if (savedAgent) await store.update((state) => { state.presets.standard = { agent: [skill] }; });
  const scans = new Map<string, number>();
  let leases = 0;
  let service: { policyFor: (preset: string) => ReturnType<typeof policyFor> } | undefined;
  let route: Parameters<HostContext['connection']['fetch']['register']>[0] | undefined;
  const disposers: (() => void)[] = [];
  cleanup.push(async () => { for (const dispose of disposers.reverse()) dispose(); });
  const services: HostServices = { tools, skills: {
        async snapshot({ scope }: { scope: string }) {
          scans.set(scope, (scans.get(scope) ?? 0) + 1);
          if (!service) throw new Error('Missing policy service');
          const policy = await service.policyFor(scope);
          const state = policy.off.includes(skill) ? 'off'
            : policy.user.some(({ name }) => name === skill) ? 'user'
            : policy.agent.some(({ name }) => name === skill) ? 'agent' : 'on';
          return { skills: [{
            name: skill, description: 'Take notes',
            ...(origin === 'file' ? { path } : origin === 'bundled' ? { resourceBase: { kind: 'directory', path: directory } } : { resourceBase: { kind: 'opaque', description: 'Virtual skill' } }),
            source: state === 'on' ? origin === 'bundled' ? 'bundled' : 'user-dsh' : PROVIDER,
            provider: state === 'on' ? 'filesystem' : PROVIDER,
            invocation: { modelInvocable: state === 'on' || state === 'agent', userInvocable: state === 'on' || state === 'user' },
          }] };
        },
      } };
  apply({
    configEditor: {
      documentPath: join(directory, 'profile.yml'),
      configuration: () => entries.map((entry) => ({ entry, inherited: { plugins: builtIn } })),
      async edit(entry, update) {
        const current = entries.find((candidate) => candidate === entry);
        if (!current) throw new Error('Unexpected preset');
        current.options.config.plugins = update(current.options.config, { plugins: builtIn }).plugins ?? [];
      },
    },
    agentPresets: {
      defaultId: 'standard',
      list: async () => configs.map(({ id }) => ({ id })),
      ...(inventory ? { compositionInventory: async () => configs.map(({ id }) => ({ id, rows: [{ moduleName: '@deepseek-ai/dsh-tool-skill', enabled: id === 'standard' }] })) } : {}),
      async acquireScope(id) {
        leases++;
        return { key: id, async [Symbol.asyncDispose]() { leases--; } };
      },
    },
    connection: { fetch: { register(value) { route = value; return () => { route = undefined; }; } } },
    provide(name, value) {
      if (name !== SERVICE) throw new Error('Unexpected service');
      // Use the plugin's own policy service as the registry's snapshot source.
      const parsed = z.object({ policyFor: z.custom<(preset: string) => ReturnType<typeof policyFor>>((fn) => typeof fn === 'function') }).parse(value);
      service = parsed;
    },
    get(name) { return services[name]; },
    effect(setup) { const dispose = setup(); if (dispose) disposers.push(dispose); },
  });
  async function request(body: object) {
    if (!route) throw new Error('Missing API route');
    return route.fetch(new Request(`http://test.local${API_PATH}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }));
  }
  return {
    request, scans, configs, skill, path,
    store,
    list: async () => listingSchema.parse(await (await request({ action: 'list' })).json()).value,
    get leases() { return leases; },
  };
}

const rootTools = {
  get(name: string, scope: string) {
    const entry = scope === 'standard' ? 'skill' : 'run_code';
    return name === entry ? { name } : undefined;
  },
};

test('older PTC roots can use explicit composition inventory without guessing', async () => {
  const f = await fixture('file', false, {
    get(name: string) { return name === 'run_code' ? { name } : undefined; },
  }, true);
  const result = await f.list();
  expect(result.errors).toEqual({});
  expect(result.modes.map(({ id, hasSkillTool }) => [id, hasSkillTool])).toEqual([
    ['standard', true], ['minimal', false],
  ]);
  expect(result.modes[0]?.tokens).toBeGreaterThan(0);
  expect(result.modes[1]?.tokens).toBeUndefined();
  expect(result.skills[0]?.modes).toEqual({ standard: 'on', minimal: 'on' });
  expect(f.leases).toBe(0);
});

test('list keeps Standard, full PTC and unregistered preset snapshots distinct', async () => {
  const f = await fixture('file', false, {
    ...rootTools,
    getRegistration(name: string, scope: string) {
      return name === 'skill' && (scope === 'standard' || scope === 'ptc')
        ? { name } : undefined;
    },
  });
  f.configs.push({ id: 'ptc', plugins: [] });
  const result = await f.list();
  expect(result.errors).toEqual({});
  expect(result.skills[0]?.modes).toEqual({ standard: 'on', minimal: 'on', ptc: 'on' });
  expect(result.modes.map(({ id, hasSkillTool }) => [id, hasSkillTool])).toEqual([
    ['standard', true], ['minimal', false], ['ptc', true],
  ]);
  expect(result.modes[1]?.tokens).toBeUndefined();
  expect(f.leases).toBe(0);
});

test('a root-only lookup cannot establish which tools run_code binds', async () => {
  const f = await fixture('file', false, rootTools);
  const result = await f.list();
  expect(result.modes.map((mode) => mode.hasSkillTool)).toEqual([true, null]);
  expect(result.modes[1]?.tokens).toBeUndefined();
  expect(result.skills[0]?.modes).toEqual({ standard: 'on', minimal: 'on' });
});

test('tool lookup failures do not discard a successful snapshot', async () => {
  const f = await fixture('file', false, {
    get() { throw new Error('root unavailable'); },
  });
  const result = await f.list();
  expect(result.skills[0]?.modes).toEqual({ standard: 'on', minimal: 'on' });
  expect(result.modes[0]?.hasSkillTool).toBeNull();
  expect(f.leases).toBe(0);
});

test.each(['file', 'bundled'] as const)('%s Skill states are immediately visible on reread, including returning to on; other presets retain their cached snapshots', async (origin) => {
  const f = await fixture(origin);
  expect((await f.list()).skills[0]?.modes).toEqual({ standard: 'on', minimal: 'on' });
  await f.list();
  expect(Object.fromEntries(f.scans)).toEqual({ standard: 1, minimal: 1 });
  for (const [index, state] of (['off', 'user', 'agent', 'on'] as const).entries()) {
    const response = await f.request({ action: 'setMode', preset: 'standard', skill: f.skill, state });
    expect(response.status).toBe(200);
    expect(savedSchema.parse(await response.json()).value.failed).toBeUndefined();
    const listing = await f.list();
    expect(listing.skills[0]?.modes).toEqual({ standard: state, minimal: 'on' });
    expect((await f.list()).skills[0]?.modes).toEqual(listing.skills[0]?.modes);
    expect(Object.fromEntries(f.scans)).toEqual({ standard: index + 2, minimal: 1 });
    expect(f.leases).toBe(0);
  }
  expect((await f.store.read()).presets.standard).toBeUndefined();
});


test('an already-saved Office restriction activates as soon as its directory is discovered, without a second selection', async () => {
  const f = await fixture('bundled', true);
  expect((await f.list()).skills[0]?.modes).toEqual({ standard: 'agent', minimal: 'on' });
  expect((await f.list()).skills[0]?.modes).toEqual({ standard: 'agent', minimal: 'on' });
  expect((await f.store.read()).skills[f.skill]?.info?.path).toBe(f.path);
  expect((await f.store.read()).presets.standard?.agent).toEqual([f.skill]);
  expect(f.leases).toBe(0);
});

test.each(['missing-file', 'virtual'] as const)('%s instructions report an error before changing saved policy or preset configuration', async (failure) => {
  const f = await fixture(failure === 'virtual' ? 'virtual' : 'file');
  await f.list();
  if (failure === 'missing-file') await rm(f.path);
  const before = await f.store.read();
  const configs = structuredClone(f.configs);
  const response = await f.request({ action: 'setMode', preset: 'standard', skill: f.skill, state: 'user' });
  expect(response.status).toBe(400);
  const error = z.object({ ok: z.literal(false), code: z.string() }).parse(await response.json());
  expect(error.code).toBe('skill-unavailable');
  expect(await f.store.read()).toEqual(before);
  expect(f.configs).toEqual(configs);
});
