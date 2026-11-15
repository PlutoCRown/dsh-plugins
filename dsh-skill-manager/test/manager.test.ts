import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summarize } from '../src/catalog.js';
import { POLICY_ROW_ID, PRESET_MODULE, PROVIDER } from '../src/constants.js';
import { writeSkill } from '../src/files.js';
import { setSkillState } from '../src/modes.js';
import { apply as applyPolicy } from '../src/policy.js';
import { planRows, refreshRows, WHEN_GONE } from '../src/rows.js';
import { StateStore } from '../src/state.js';
import { catalogTokens } from '../src/tokens.js';
import type { PluginRow } from '../src/rows.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'skill-manager-'));
  directories.push(directory);
  return directory;
}

test('a mode gains one guarded policy row when a skill is turned off, and loses it when every skill is on', async () => {
  const builtIn: PluginRow[] = [{ id: 'persona', name: 'persona' }];
  const config = { id: 'standard', plugins: structuredClone(builtIn) };
  let edits = 0;
  const editor = {
    configuration: () => [
      {
        entry: { options: { name: PRESET_MODULE, config } },
        inherited: { plugins: builtIn },
      },
    ],
    async edit(
      _entry: unknown,
      update: (
        current: { plugins?: PluginRow[] },
        inherited: { plugins?: PluginRow[] },
      ) => { plugins?: PluginRow[] },
    ) {
      edits += 1;
      config.plugins = update(config, { plugins: builtIn }).plugins ?? [];
    },
  };
  const directory = await temp();
  const path = join(directory, 'SKILL.md');
  await writeFile(path, '---\nname: notes\ndescription: Take notes\n---\n\nBody\n');
  const store = new StateStore(directory);
  await store.update((state) => { state.skills.notes = { info: { path } }; });
  const mounted = await setSkillState(
    editor,
    store,
    'standard',
    'notes',
    'off',
  );
  expect(mounted.mounted).toBe(true);
  expect(config.plugins.at(-1)?.id).toBe(POLICY_ROW_ID);
  expect(config.plugins.at(-1)?.disabled).toEqual({ __jsExpr: WHEN_GONE });
  expect((await store.read()).presets.standard?.off).toEqual(['notes']);
  await setSkillState(editor, store, 'standard', 'notes', 'off');
  expect(edits).toBe(1);
  await setSkillState(editor, store, 'standard', 'notes', 'user');
  expect((await store.read()).presets.standard?.user).toEqual(['notes']);
  expect((await store.read()).presets.standard?.off).toBeUndefined();
  await setSkillState(editor, store, 'standard', 'notes', 'on');
  expect(config.plugins.some((row) => row.id === POLICY_ROW_ID)).toBe(false);
  expect((await store.read()).presets.standard).toBeUndefined();
});

test.each([
  '{',
  JSON.stringify({ presets: {} }),
  JSON.stringify({ version: 0, presets: {} }),
  JSON.stringify({ version: 2, presets: {} }),
])('an invalid state file is reported and left unchanged: %s', async (text) => {
  const directory = await temp();
  const file = join(directory, 'state.json');
  await writeFile(file, text);
  const store = new StateStore(directory);
  await expect(store.read()).rejects.toThrow(/损坏/);
  await expect(store.update(() => undefined)).rejects.toThrow(/损坏/);
  expect(await readFile(file, 'utf8')).toBe(text);
});

test('policy entries are settings, and a real file still supplies the description', () => {
  const view = summarize(
    [
      {
        id: 'standard',
        skills: [
          {
            name: 'notes',
            description: 'Take notes',
            path: '/tmp/notes/SKILL.md',
            source: 'user-dsh',
            provider: 'filesystem',
            invocation: { modelInvocable: true, userInvocable: true },
          },
          {
            name: 'hidden',
            description: 'hidden',
            provider: PROVIDER,
            invocation: { modelInvocable: false, userInvocable: false },
          },
        ],
      },
      {
        id: 'quiet',
        skills: [
          {
            name: 'notes',
            provider: PROVIDER,
            invocation: { modelInvocable: true, userInvocable: false },
          },
        ],
      },
    ],
    {
      hidden: {
        description: 'Kept',
        path: '/tmp/hidden/SKILL.md',
        source: 'user-dsh',
      },
    },
  );
  const notes = view.skills.find((skill) => skill.name === 'notes');
  expect(notes?.modes).toEqual({ standard: 'on', quiet: 'agent' });
  expect(notes?.description).toBe('Take notes');
  expect(view.skills.find((skill) => skill.name === 'hidden')).toMatchObject({
    description: 'Kept',
    modes: { standard: 'off' },
  });
});

test('an empty catalog injects nothing, and a new built-in row survives the policy row', () => {
  expect(catalogTokens([])).toBe(0);
  expect(
    catalogTokens([{ name: 'notes', description: '记笔记' }]),
  ).toBeGreaterThan(0);
  const builtIn = [
    { id: 'persona', name: 'persona' },
    { id: 'added', name: 'added' },
  ];
  const current = planRows({
    current: [{ id: 'persona', name: 'persona' }],
    builtIn: [{ id: 'persona', name: 'persona' }],
    base: [{ id: 'persona', name: 'persona' }],
    preset: 'standard',
    wanted: true,
  });
  const refreshed = refreshRows({
    current,
    builtIn,
    base: [{ id: 'persona', name: 'persona' }],
    preset: 'standard',
  });
  expect(refreshed?.map((row) => row.id)).toEqual([
    'persona',
    'added',
    POLICY_ROW_ID,
  ]);
});

test('the policy provider shadows a turned-off skill and republishes a user-only file', async () => {
  const directory = await temp();
  const path = join(directory, 'SKILL.md');
  await writeFile(
    path,
    '---\nname: notes\ndescription: Take notes\n---\n\nBody\n',
  );
  let provider!: {
    list(): Promise<
      {
        name: string;
        invocation: { modelInvocable: boolean; userInvocable: boolean };
        locator: { kind: string };
      }[]
    >;
    get(candidate: { locator: { kind: string } }): Promise<unknown>;
  };
  applyPolicy(
    {
      get: () => ({
        policyFor: async () => ({
          off: ['hidden'],
          user: [{ name: 'notes', path, description: 'Take notes' }],
          agent: [],
        }),
        watch: () => () => undefined,
      }),
      skills: {
        registerProvider(create) {
          provider = create({
            signal: new AbortController().signal,
            invalidate() { },
          }) as typeof provider;
          return () => undefined;
        },
      },
      effect(run) {
        run();
      },
    },
    { preset: 'standard' },
  );
  const listed = await provider.list();
  expect(listed.find((item) => item.name === 'hidden')?.invocation).toEqual({
    modelInvocable: false,
    userInvocable: false,
  });
  expect(listed.find((item) => item.name === 'notes')?.invocation).toEqual({
    modelInvocable: false,
    userInvocable: true,
  });
  expect(await provider.get({ locator: { kind: 'off' } })).toBeUndefined();
  expect(
    await provider.get(listed.find((item) => item.name === 'notes')!),
  ).toMatchObject({
    content: 'Body',
  });
});

test('an edit notices a concurrent change', async () => {
  const path = join(await temp(), 'SKILL.md');
  const original = '---\nname: notes\ndescription: Take notes\n---\n\nBody\n';
  await writeFile(path, original);
  await expect(
    writeSkill(
      path,
      'notes',
      '---\nname: notes\ndescription: Take notes\n---\n\nChanged\n',
      'stale',
      false,
    ),
  ).rejects.toThrow(/改过/);
  expect(
    await writeSkill(
      path,
      'notes',
      '---\nname: notes\ndescription: Take notes\n---\n\nChanged\n',
      await readFile(path, 'utf8'),
      false,
    ),
  ).toBe(true);
});
