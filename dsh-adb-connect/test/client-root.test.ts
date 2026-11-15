import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildClient, readClientRegistration } from '../../tooling/client.js';
import type { AdbCommandContribution, AdbClientContext } from '../src/client-types.js';
import type { PairingSession } from '../src/client-session.js';

let directory = '',
  source = '';
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'adb-react-client-'));
  const output = join(directory, 'client.js');
  await buildClient(
    new URL('../src/client-entry.ts', import.meta.url).pathname,
    output,
    '@plutocrown/dsh-adb-connect',
  );
  source = await readFile(output, 'utf8');
});
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function fixture() {
  const views: { pairing: PairingSession; onClose(): void; dialogRef: { current: unknown } }[] = [];
  const roots: { unmounts: number }[] = [],
    containers: { removed: boolean }[] = [];
  let focused = 0,
    restored = 0,
    unregisters = 0,
    failMount = false;
  const effects: (() => void)[] = [];
  let dispose = () => {},
    command!: AdbCommandContribution;
  const registration = readClientRegistration(source, '@plutocrown/dsh-adb-connect', {
    document: {
      activeElement: {
        focus() {
          restored++;
        },
      },
      createElement() {
        const container = {
          removed: false,
          remove() {
            this.removed = true;
          },
        };
        containers.push(container);
        return container;
      },
      body: { append() {} },
    },
    AbortController,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    fetch() {
      throw new Error('Mount ownership checks must not contact a service');
    },
  });
  const client = registration.factory((specifier) => {
    if (specifier === 'react')
      return {
        createRef: () => ({ current: null }),
        createElement: (_type: unknown, props: unknown) => props,
      };
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives')
      return { IconLinkOutlineRegular: () => null };
    if (specifier === 'react-dom/client')
      return {
        createRoot() {
          if (failMount) throw new Error('mock renderer unavailable');
          const root = {
            unmounts: 0,
            unmount() {
              this.unmounts++;
            },
            render(view: (typeof views)[number]) {
              view.dialogRef.current = {
                focus() {
                  focused++;
                },
              };
              views.push(view);
            },
          };
          roots.push(root);
          return root;
        },
      };
    throw new Error('Unexpected host module: ' + specifier);
  }) as { apply(ctx: AdbClientContext): void };
  client.apply({
    effect(setup) {
      const cleanup = setup();
      if (cleanup) effects.push(cleanup);
    },
    commandUi: {
      register(value) {
        command = value;
        return () => {
          unregisters++;
        };
      },
    },
    on(_event, listener) {
      dispose = listener;
    },
  });
  return {
    roots,
    views,
    containers,
    command,
    focused: () => focused,
    restored: () => restored,
    unregisters: () => unregisters,
    fail(value: boolean) {
      failMount = value;
    },
    dispose() {
      dispose();
      for (const effect of effects.splice(0)) effect();
    },
  };
}

test('reopening focuses the existing React root and keeps the chat captured at first open', () => {
  const f = fixture();
  try {
    f.command.ui.run({ sessionId: 'first-chat' });
    f.command.ui.run({ sessionId: 'second-chat' });
    expect(f.roots).toHaveLength(1);
    expect(f.focused()).toBe(1);
    expect(f.views[0]!.pairing.sessionId).toBe('first-chat');
  } finally {
    f.dispose();
  }
  expect(f.roots[0]!.unmounts).toBe(1);
  expect(f.containers[0]!.removed).toBe(true);
  expect(f.restored()).toBe(1);
  expect(f.unregisters()).toBe(1);
});

test('late close callbacks cannot unmount a replacement dialog, and disposal releases its root once', () => {
  const f = fixture();
  f.command.ui.run({ sessionId: 'first-chat' });
  const oldClose = f.views[0]!.onClose;
  oldClose();
  f.command.ui.run({ sessionId: 'new-chat' });
  oldClose();
  expect(f.roots[0]!.unmounts).toBe(1);
  expect(f.roots[1]!.unmounts).toBe(0);
  f.dispose();
  f.dispose();
  expect(f.roots[1]!.unmounts).toBe(1);
  expect(f.containers.every((container) => container.removed)).toBe(true);
});

test('a failed renderer mount releases the container and allows the next open to recover', () => {
  const f = fixture();
  f.fail(true);
  expect(() => f.command.ui.run({ sessionId: 'chat' })).toThrow('mock renderer unavailable');
  expect(f.containers[0]!.removed).toBe(true);
  f.fail(false);
  f.command.ui.run({ sessionId: 'chat' });
  f.dispose();
  expect(f.roots[0]!.unmounts).toBe(1);
});
