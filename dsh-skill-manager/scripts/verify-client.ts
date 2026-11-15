/** Confirm the built client registers the settings section and does not touch the network while loading. */
import { strict as assert } from 'node:assert';
import { readClientRegistration } from '../../tooling/client.js';

const registered = readClientRegistration(
  await Bun.file(new URL('../dist/client.js', import.meta.url)).text(),
  '@plutocrown/dsh-skill-manager',
  {
    document: {
      baseURI: 'http://dsh.local/',
      createElement: () => ({}),
      head: { append() {} },
    },
    AbortController,
    URL,
    fetch() {
      throw new Error('loading the client must not fetch');
    },
  },
);
const slots: string[] = [];
const client = registered.factory((specifier) => {
  if (specifier === 'react')
    return {
      useState: () => [undefined, () => undefined],
      useEffect: () => undefined,
      useCallback: (fn: unknown) => fn,
      Fragment: 'fragment',
      Component: class {},
    };
  if (specifier === '@deepseek-ai/dsh-client-ui-primitives') return {};
  throw new Error(`Unexpected dependency: ${specifier}`);
}) as { inject: string[]; apply(ctx: unknown): void };
assert.equal([...client.inject].join(','), 'slots,locale');
client.apply({
  effect(setup: () => void) {
    setup();
  },
  locale: {
    register() {
      return () => undefined;
    },
    bind: () => (key: string) => key,
  },
  slots: {
    inject(slot: string, setup: () => void) {
      slots.push(slot);
      setup();
    },
    register(options: { id: string }) {
      assert.equal(options.id, 'plutocrown-skill-manager');
      return () => undefined;
    },
  },
});
assert.equal(slots.join(','), 'settings.section,settings.section.icon');
