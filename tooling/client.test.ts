import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildClient, readClientRegistration } from './client.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function fixture(extension: 'ts' | 'tsx') {
  const root = await mkdtemp(join(tmpdir(), 'dsh-client-build-'));
  directories.push(root);
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { jsx: 'react' } }),
  );
  await writeFile(
    join(root, 'local.ts'),
    "export const marker = 'bundled local module';",
  );
  await writeFile(
    join(root, `client.${extension}`),
    `
import * as React from 'react';
import { IconLinkOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { marker } from './local.js';
globalThis.lifecycle.materialized++;
export const inject = ['slots'];
export const sharedHook = React.useState;
export { marker };
export function render() { return ${extension === 'tsx' ? '<IconLinkOutlineRegular />' : 'React.createElement(IconLinkOutlineRegular)'}; }
export function apply(ctx) {
  ctx.effect(() => { globalThis.lifecycle.active++; return () => { globalThis.lifecycle.active--; }; });
}
`,
  );
  const output = join(root, 'client.js');
  await buildClient(
    join(root, `client.${extension}`),
    output,
    '@fixture/client',
  );
  return await readFile(output, 'utf8');
}

for (const extension of ['ts', 'tsx'] as const)
  test(`${extension}: built client stays lazy, uses host singletons and preserves lifecycle cleanup`, async () => {
    const source = await fixture(extension),
      lifecycle = { materialized: 0, active: 0 };
    const registration = readClientRegistration(
      source,
      '@fixture/client',
      {
        lifecycle,
      },
    );
    expect(lifecycle.materialized).toBe(0);
    const icon = () => null,
      element = {},
      sharedHook = () => {};
    const dependencies = new Set<string>();
    const exports = registration.factory((specifier) => {
      dependencies.add(specifier);
      if (specifier === 'react')
        return {
          useState: sharedHook,
          createElement(component: unknown) {
            expect(component).toBe(icon);
            return element;
          },
        };
      if (specifier === '@deepseek-ai/dsh-client-ui-primitives')
        return { IconLinkOutlineRegular: icon };
      throw new Error(`Unexpected external: ${specifier}`);
    }) as {
      sharedHook: unknown;
      marker: string;
      render(): unknown;
      apply(ctx: { effect(setup: () => () => void): void }): void;
    };
    expect(dependencies).toEqual(
      new Set(['react', '@deepseek-ai/dsh-client-ui-primitives']),
    );
    expect(exports.sharedHook).toBe(sharedHook);
    expect(exports.render()).toBe(element);
    expect(exports.marker).toBe('bundled local module');
    expect(lifecycle.materialized).toBe(1);
    const cleanups: (() => void)[] = [];
    exports.apply({
      effect(setup) {
        cleanups.push(setup());
      },
    });
    expect(lifecycle.active).toBe(1);
    for (const cleanup of cleanups) cleanup();
    expect(lifecycle.active).toBe(0);
  });

test('missing host dependencies fail at materialization before business module effects', async () => {
  const source = await fixture('ts'),
    lifecycle = { materialized: 0, active: 0 };
  const registration = readClientRegistration(source, '@fixture/client', {
    lifecycle,
  });
  expect(() =>
    registration.factory(() => {
      throw new Error('host module unavailable');
    }),
  ).toThrow('host module unavailable');
  expect(lifecycle.materialized).toBe(0);
});

test('client inspection rejects a wrong package registration or an eager module body', () => {
  expect(() =>
    readClientRegistration(
      'window.__ModuleLoader__.load({id:"other",factory(){return {}}});',
      '@fixture/client',
    ),
  ).toThrow();
  expect(() =>
    readClientRegistration(
      'document.head.append("eager");',
      '@fixture/client',
    ),
  ).toThrow();
});

test('CSS and SVG assets stay inside the lazy client bundle and SVG props use the host React instance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-client-assets-'));
  directories.push(root);
  const css = '.fixture { color: var(--fixture-color); }';
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { jsx: 'react' } }),
  );
  await writeFile(join(root, 'panel.css'), css);
  await writeFile(
    join(root, 'glyph.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M2 8h12"/></svg>',
  );
  await writeFile(
    join(root, 'client.ts'),
    `
import styles from './panel.css' with { type: 'text' };
export { default as Icon } from './glyph.svg?react';
export function apply(ctx) { ctx.effect(() => ctx.mount(styles)); }
`,
  );
  const output = join(root, 'client.js');
  await buildClient(join(root, 'client.ts'), output, '@fixture/assets');
  const registration = readClientRegistration(
    await readFile(output, 'utf8'),
    '@fixture/assets',
  );
  const dependencies = new Set<string>();
  const client = registration.factory((specifier) => {
    dependencies.add(specifier);
    if (specifier !== 'react')
      throw new Error(`Unexpected external asset: ${specifier}`);
    return {
      createElement: (_type: unknown, props: object) => ({ props }),
    };
  }) as {
    Icon(props: object): { props: Record<string, unknown> };
    apply(ctx: unknown): void;
  };
  expect(dependencies).toEqual(new Set(['react']));
  expect(client.Icon({}).props.stroke).toBe('currentColor');
  expect(
    client.Icon({
      width: 24,
      stroke: 'var(--fixture-color)',
      className: 'fixture',
    }).props,
  ).toMatchObject({
    width: 24,
    stroke: 'var(--fixture-color)',
    className: 'fixture',
  });
  let active = 0;
  const cleanup: (() => void)[] = [];
  client.apply({
    effect: (setup: () => () => void) => cleanup.push(setup()),
    mount(styles: string) {
      expect(styles).toBe(css);
      active++;
      return () => {
        active--;
      };
    },
  });
  expect(active).toBe(1);
  cleanup.forEach((dispose) => dispose());
  expect(active).toBe(0);
});
