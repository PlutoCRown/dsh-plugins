/** Preserve the ADB client's build-time registration and activation check. */
import { strict as assert } from 'node:assert';
import { readClientRegistration } from '../../tooling/client.js';
import type { AdbCommandContribution } from '../src/client-types.js';
import type { createAdbConnectClient } from '../src/client.js';

let command: AdbCommandContribution | undefined;
const registered = readClientRegistration(
  await Bun.file(new URL('../dist/client.js', import.meta.url)).text(),
  '@plutocrown/dsh-adb-connect',
  {
    document: {},
    AbortController,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    fetch() {
      throw new Error('Client activation must not perform network requests');
    },
  },
);
const client = registered.factory((specifier) => {
  if (specifier === 'react') return {};
  if (specifier === 'react-dom/client')
    return {
      createRoot() {
        throw new Error('Activation must not mount a dialog');
      },
    };
  if (specifier === '@deepseek-ai/dsh-client-ui-primitives') return {};
  throw new Error(`Unexpected host dependency: ${specifier}`);
}) as ReturnType<typeof createAdbConnectClient>;
client.apply({
  effect(setup) {
    setup();
  },
  locale: { register: () => () => {}, bind: () => (key: string) => key },
  commandUi: {
    register(value) {
      command = value;
      return () => {};
    },
  },
  on() {},
});
assert.ok(command, 'Built client must activate its command contribution');
assert.equal(
  typeof command.icon,
  'function',
  'The command must include its phone icon',
);
