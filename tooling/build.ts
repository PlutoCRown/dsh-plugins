import { mkdir, rm, writeFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { buildClient } from './client.js';
import { run, type Project } from './project.js';

export async function build(project: Project): Promise<void> {
  const { root, manifest } = project,
    config = manifest.dshBuild,
    outdir = resolve(root, 'dist');
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  if (config.buildAssets) await run(['bun', config.buildAssets], root);
  async function compile(entry: string) {
    const result = await Bun.build({
      entrypoints: [resolve(root, `src/${entry}.ts`)],
      target: 'node',
      format: 'esm',
      plugins: config.bundleHost
        ? []
        : [
            {
              name: 'host-module-boundaries',
              setup(builder) {
                builder.onResolve({ filter: /^\.\/.*\.js$/ }, ({ path }) => ({
                  path,
                  external: true,
                }));
              },
            },
          ],
      packages: 'external',
      minify: false,
      sourcemap: 'none',
      outdir,
      naming: `${entry}.js`,
    });
    if (!result.success)
      throw new AggregateError(
        result.logs,
        `Build failed: ${manifest.name}/${entry}`,
      );
  }
  for (const entry of config.nodeEntries) await compile(entry);
  let client = config.clientEntry;
  if (!client) {
    try {
      await access(resolve(root, 'src/client.tsx'));
      client = 'src/client.tsx';
    } catch {
      client = 'src/client.ts';
    }
  }
  await buildClient(
    resolve(root, client),
    resolve(outdir, 'client.js'),
    manifest.name,
  );
  await run(
    ['bun', 'x', '--no-install', 'tsc', '-p', 'tsconfig.build.json'],
    root,
  );
  const require = createRequire(import.meta.url);
  const typescript = (
    await Bun.file(require.resolve('typescript/package.json')).json()
  ).version;
  await writeFile(
    resolve(outdir, 'build-info.json'),
    JSON.stringify(
      { package: manifest.name, typescript, bun: Bun.version },
      null,
      2,
    ) + '\n',
  );
  if (config.verifyClient) await run(['bun', config.verifyClient], root);
  console.log(`Built ${manifest.name} with Bun ${Bun.version}`);
}
