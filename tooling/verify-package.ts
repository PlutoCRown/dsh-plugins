import { strict as assert } from 'node:assert';
import {
  mkdtemp,
  readFile,
  rm,
  access,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import {
  archiveName,
  run,
  type Project,
  type Manifest,
} from './project.js';
import { readClientRegistration } from './client.js';

export async function verifyPackage(
  project: Project,
  archivePath?: string,
): Promise<void> {
  const archive = resolve(
    project.root,
    archivePath ?? `artifacts/${archiveName(project.manifest)}`,
  );
  const sandbox = await mkdtemp(join(tmpdir(), 'dsh-plugin-package-'));
  try {
    const listing = Bun.spawn(['tar', '-tzf', archive], {
      stdout: 'pipe',
      stderr: 'inherit',
    });
    const paths = (await new Response(listing.stdout).text())
      .trim()
      .split('\n');
    assert.equal(await listing.exited, 0);
    for (const path of paths) {
      assert.ok(
        path.startsWith('package/') &&
          !isAbsolute(path) &&
          !path.split('/').includes('..'),
        `Invalid archive path: ${path}`,
      );
      assert.ok(
        !/(?:^|\/)(?:node_modules|__pycache__|\.venv|\.data|test|tests|tooling|scripts|dev|outputs)(?:\/|$)|\.pyc$|(?:^|\/)\.env(?:\.|$)/.test(
          path,
        ),
        `Development/private file in archive: ${path}`,
      );
    }
    await run(['tar', '-xzf', archive, '-C', sandbox], project.root);
    const packed = join(sandbox, 'package');
    const manifest = JSON.parse(
      await readFile(join(packed, 'package.json'), 'utf8'),
    ) as Manifest;
    assert.equal(manifest.name, project.manifest.name);
    // A release must not depend on the monorepo or a sibling package at runtime.
    for (const dependencies of [
      manifest.dependencies,
      manifest.optionalDependencies,
      manifest.peerDependencies,
    ])
      for (const [name, version] of Object.entries(dependencies ?? {})) {
        assert.ok(
          !/^(?:workspace:|file:|link:|\.\.?\/|\/)/.test(version),
          `Local dependency in release: ${name}`,
        );
      }
    for (const entry of Object.values(manifest.exports))
      for (const file of typeof entry === 'string'
        ? [entry]
        : Object.values(entry)) {
        if (!file.includes('*')) await access(join(packed, file));
        else
          assert.ok(
            [...new Bun.Glob(file.replace(/^\.\//, '')).scanSync(packed)]
              .length,
            `Missing exported resource: ${file}`,
          );
      }
    for (const file of manifest.files) {
      if (!file.includes('*')) await access(join(packed, file));
      else
        assert.ok(
          [...new Bun.Glob(file).scanSync(packed)].length,
          `Missing packaged resource: ${file}`,
        );
    }
    for (const entry of project.manifest.dshBuild.nodeEntries) {
      await access(join(packed, `dist/${entry}.js`));
      await access(join(packed, `dist/${entry}.d.ts`));
    }
    await access(join(packed, 'dist/build-info.json'));
    await writeFile(
      join(sandbox, 'package.json'),
      JSON.stringify({ private: true, type: 'module' }),
    );
    // Deliberately outside the workspace, with normal installation lifecycle behavior.
    await run(['bun', 'add', '--production', archive], sandbox);
    await run(
      [
        'node',
        '--input-type=module',
        '-e',
        `const m=await import(${JSON.stringify(manifest.name)});if(typeof m.apply!=="function")process.exit(1)`,
      ],
      sandbox,
    );
    readClientRegistration(
      await readFile(join(packed, 'dist/client.js'), 'utf8'),
      manifest.name,
    );
    if (project.manifest.dshBuild.packageChecks)
      await run(
        [
          'bun',
          resolve(project.root, project.manifest.dshBuild.packageChecks),
          packed,
          sandbox,
        ],
        project.root,
      );
    console.log(
      `Verified independent production installation: ${manifest.name}`,
    );
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
}
