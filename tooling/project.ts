import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

export const workspace = resolve(import.meta.dir, '..');
export interface Manifest {
  name: string;
  version: string;
  exports: Record<string, string | { import: string; types: string }>;
  files: string[];
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  dshBuild: {
    nodeEntries: string[];
    bundleHost?: boolean;
    clientEntry?: string;
    buildAssets?: string;
    verifyClient?: string;
    tests?: boolean;
    packageChecks?: string;
  };
}
export interface Project {
  root: string;
  directory: string;
  manifest: Manifest;
}
export async function projects(): Promise<Project[]> {
  const { workspaces } = JSON.parse(
    await readFile(resolve(workspace, 'package.json'), 'utf8'),
  ) as {
    workspaces: string[];
  };
  return Promise.all(
    workspaces.map(async (directory) => {
      const root = resolve(workspace, directory);
      const manifest = JSON.parse(
        await readFile(resolve(root, 'package.json'), 'utf8'),
      ) as Manifest;
      if (
        !manifest.name ||
        !manifest.version ||
        !manifest.dshBuild?.nodeEntries?.length
      )
        throw new Error(`Missing build configuration: ${directory}`);
      return { root, directory: basename(root), manifest };
    }),
  );
}
export async function run(command: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(command, {
    cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if ((await child.exited) !== 0)
    throw new Error(`Command failed in ${basename(cwd)}: ${command.join(' ')}`);
}
export const archiveName = (
  manifest: Pick<Manifest, 'name' | 'version'>,
): string =>
  `${manifest.name.replace(/^@/, '').replaceAll('/', '-')}-${manifest.version}.tgz`;
