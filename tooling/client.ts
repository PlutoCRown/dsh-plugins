import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { svgComponents } from './assets.js';

export interface ClientRegistration {
  id: string;
  factory(
    require: (specifier: string) => unknown,
  ): Record<string, unknown>;
}

/** Inspect registration without materializing a plugin or touching browser services. */
export function readClientRegistration(
  source: string,
  id: string,
  globals: Record<string, unknown> = {},
): ClientRegistration {
  let registration: ClientRegistration | undefined;
  new Script(source, { filename: `${id}/client.js` }).runInNewContext({
    ...globals,
    window: {
      __ModuleLoader__: {
        load(value: ClientRegistration) {
          assert.equal(
            registration,
            undefined,
            'A client entry must register exactly one module',
          );
          registration = value;
        },
      },
    },
  });
  assert.equal(
    registration?.id,
    id,
    'Client registration must match the package name',
  );
  assert.equal(typeof registration?.factory, 'function');
  return registration!;
}

/** Compile standard ESM/TSX into DSH's lazy, host-scoped CommonJS factory. */
export async function buildClient(
  entrypoint: string,
  outfile: string,
  id: string,
): Promise<void> {
  const result = await Bun.build({
    entrypoints: [entrypoint],
    target: 'browser',
    format: 'cjs',
    jsx: {
      runtime: 'classic',
      factory: 'React.createElement',
      fragment: 'React.Fragment',
      development: false,
    },
    packages: 'bundle',
    plugins: [svgComponents()],
    external: [
      'react',
      'react/*',
      'react-dom',
      'react-dom/*',
      '@deepseek-ai/*',
    ],
    minify: false,
    sourcemap: 'none',
  });
  if (!result.success)
    throw new AggregateError(result.logs, `Client build failed: ${id}`);
  assert.equal(
    result.outputs.length,
    1,
    'Client entry must be self-contained',
  );
  const body = await result.outputs[0]!.text();
  // All module bodies, including bundled local imports, execute only inside factory.
  // Its require comes from DSH, preserving platform singletons and dependency tracking.
  const source = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(id)},
  factory(require) {
    const module = { exports: {} };
    (function(module, exports, require) {
${body}
    })(module, module.exports, require);
    return module.exports;
  }
});
`;
  readClientRegistration(source, id);
  await writeFile(outfile, source);
}
