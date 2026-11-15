import { resolve } from 'node:path';
import { readdir } from 'node:fs/promises';
import { build } from './build.js';
import { verifyPackage } from './verify-package.js';
import { projects, workspace, run, type Project } from './project.js';

const commands = [
  'check',
  'test',
  'build',
  'validate',
  'pack',
  'archive',
  'verify:package',
  'verify',
] as const;
type Command = (typeof commands)[number];
const [action, ...args] = process.argv.slice(2);
if (!commands.includes(action as Command))
  throw new Error(
    `Usage: bun tooling/run.ts <${commands.join('|')}> [plugin ...]`,
  );
const all = await projects(),
  local = all.find((project) => project.root === resolve(process.cwd()));
let archive: string | undefined;
let selected: Project[];
if (local) {
  selected = [local];
  if (args.length) {
    if (action !== 'verify:package' || args.length !== 1)
      throw new Error(
        'Only verify:package accepts an archive argument inside a plugin.',
      );
    archive = args[0];
  }
} else {
  if (action === 'archive')
    throw new Error(
      'archive is the plugin pack script used after its prepack lifecycle. Use pack at workspace level.',
    );
  if (resolve(process.cwd()) !== workspace)
    throw new Error(
      'Run from the dsh-plugins workspace or a plugin directory.',
    );
  selected = args.length
    ? [
        ...new Set(
          args.map((name) => {
            const project = all.find(
              (item) => item.directory === name || item.manifest.name === name,
            );
            if (!project) throw new Error(`Unknown plugin: ${name}`);
            return project;
          }),
        ),
      ]
    : all;
}
async function check(project: Project) {
  await run(
    ['bun', 'check', '--no-script', '-p', 'tsconfig.json'],
    project.root,
  );
}
async function test(project: Project) {
  if (project.manifest.dshBuild.tests === false) return;
  async function containsTests(directory: string): Promise<boolean> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (
        entry.name.startsWith('.') ||
        ['node_modules', 'dist', 'artifacts', 'outputs', 'dev'].includes(
          entry.name,
        )
      )
        continue;
      if (
        entry.isDirectory() &&
        (await containsTests(resolve(directory, entry.name)))
      )
        return true;
      if (
        entry.isFile() &&
        /\.(?:test|spec)\.[cm]?[jt]sx?$|_(?:test|spec)_/.test(entry.name)
      )
        return true;
    }
    return false;
  }
  if (await containsTests(project.root)) {
    await run(['bun', 'test'], project.root);
    return;
  }
  console.log(`No offline tests in ${project.directory}; skipped.`);
}
async function validate(project: Project) {
  await check(project);
  await test(project);
  await build(project);
}
if (['check', 'validate', 'pack', 'verify'].includes(action!))
  await run(['bun', 'check', '--no-script', '-p', 'tsconfig.json'], workspace);
if (['test', 'validate', 'pack', 'verify'].includes(action!))
  await run(['bun', 'test', './tooling'], workspace);
for (const project of selected) {
  console.log(`\n${action}: ${project.manifest.name}`);
  switch (action as Command) {
    case 'check':
      await check(project);
      break;
    case 'test':
      await test(project);
      break;
    case 'build':
      await build(project);
      break;
    case 'validate':
      await validate(project);
      break;
    // `bun run pack` has already executed that plugin's prepack hook.
    case 'archive':
      await run(
        ['bun', 'pm', 'pack', '--ignore-scripts', '--destination', 'artifacts'],
        project.root,
      );
      break;
    case 'pack':
    case 'verify':
      await validate(project);
      await run(
        ['bun', 'pm', 'pack', '--ignore-scripts', '--destination', 'artifacts'],
        project.root,
      );
      if (action === 'verify') await verifyPackage(project);
      break;
    case 'verify:package':
      await verifyPackage(project, archive);
      break;
  }
}
