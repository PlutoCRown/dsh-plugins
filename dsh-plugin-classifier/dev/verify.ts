import fs from 'node:fs/promises';
import { connectClassifier } from './session.js';
import type { ScanReport } from '../src/scanner.js';

const { headers, url, catalog, scan } = await connectClassifier();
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
  const report = await scan(item.id);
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
const unauthorized = await fetch(url('catalog'));
const traversal = await fetch(url('scan?id=../../etc/passwd'), {
  headers,
});
console.log(
  JSON.stringify({
    unauthenticatedStatus: unauthorized.status,
    arbitraryPathStatus: traversal.status,
  }),
);
if (![401, 403].includes(unauthorized.status) || traversal.status !== 400)
  process.exitCode = 1;
