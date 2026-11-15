import fs from 'node:fs/promises';
import { connect } from './session.js';
import type { Catalog } from '../src/types.js';
import type { ScanReport } from '../src/scanner.js';

const { base, headers } = await connect();
async function get<T>(route: string): Promise<T> {
  const response = await fetch(
    new URL(`plugin-classifier/${route}`, base),
    { headers },
  );
  if (!response.ok)
    throw new Error(
      `${route}: HTTP ${response.status}: ${await response.text()}`,
    );
  return (await response.json()) as T;
}
const catalog = await get<Catalog>('catalog?refresh=1');
console.log(
  JSON.stringify({
    plugins: catalog.plugins.length,
    thirdParty: catalog.plugins
      .filter((plugin) => plugin.thirdParty)
      .map((plugin) => plugin.specifier),
    diagnostics: catalog.diagnostics.length,
  }),
);
const names = [
  'dsh-tool-fs',
  'dsh-tool-bash',
  'dsh-persona',
  'dsh-agent-instructions',
  'dsh-time-context',
  'dsh-better-sidebar',
  'dsh-agent-preset',
  'dsh-skill-filesystem',
  '@plutocrown/dsh-plugin-classifier',
];
const reports: Record<string, ScanReport> = {};
for (const name of names) {
  const item = catalog.plugins.find(
    (plugin) =>
      plugin.specifier === name || plugin.specifier === `@deepseek-ai/${name}`,
  );
  if (!item) {
    console.log(JSON.stringify({ name, missing: true }));
    continue;
  }
  const report = await get<ScanReport>(
    `scan?id=${encodeURIComponent(item.id)}`,
  );
  reports[item.id] = report;
  console.log(
    JSON.stringify({
      name: item.specifier,
      tools: report.toolDefinitions.map((tool) => tool.name),
      prompts: report.promptOperations.map((operation) => operation.api),
      slots: [...new Set(report.uiSlots.map((slot) => slot.slot))],
      skills: report.packagedSkills.map((skill) => skill.name),
      errors: report.errors,
      unknown: report.unresolved.length,
      files: report.scannedFiles.length,
    }),
  );
}
await fs.mkdir(new URL('../outputs/', import.meta.url), { recursive: true });
await fs.writeFile(
  new URL('../outputs/live-verification.json', import.meta.url),
  JSON.stringify({ catalog, reports }, null, 2),
);
const unauthorized = await fetch(
  new URL('plugin-classifier/catalog', base),
);
const traversal = await fetch(
  new URL('plugin-classifier/scan?id=../../etc/passwd', base),
  {
    headers,
  },
);
console.log(
  JSON.stringify({
    unauthenticatedStatus: unauthorized.status,
    arbitraryPathStatus: traversal.status,
  }),
);
if (unauthorized.status !== 403 || traversal.status !== 404)
  process.exitCode = 1;
