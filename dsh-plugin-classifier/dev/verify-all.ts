import fs from 'node:fs/promises';
import { connect } from './session.js';
import type { Catalog } from '../src/types.js';
import type { ScanReport } from '../src/scanner.js';

const { base, headers } = await connect();
async function get<T>(route: string): Promise<T> {
  const res = await fetch(new URL(`plugin-classifier/${route}`, base), {
    headers,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
const catalog = await get<Catalog>('catalog');
const reports: Record<string, ScanReport> = {};
let index = 0;
const start = Date.now();
async function worker(): Promise<void> {
  while (index < catalog.plugins.length) {
    const plugin = catalog.plugins[index++];
    reports[plugin.id] = await get<ScanReport>(
      `scan?id=${encodeURIComponent(plugin.id)}`,
    );
    if (Object.keys(reports).length % 50 === 0)
      console.log(
        `Scanned ${Object.keys(reports).length}/${catalog.plugins.length}`,
      );
  }
}
await Promise.all([worker(), worker()]);
const entries = Object.values(reports);
const errors = catalog.plugins.flatMap((plugin) =>
  reports[plugin.id].errors.map((error) => ({
    specifier: plugin.specifier,
    error,
  })),
);
const html = await (await fetch(base, { headers })).text();
const summary = {
  modules: entries.length,
  durationMs: Date.now() - start,
  modulesWithTools: entries.filter((report) => report.toolDefinitions.length)
    .length,
  identifiedToolNames: entries.reduce(
    (count, report) => count + report.toolDefinitions.length,
    0,
  ),
  modulesWithContextOperations: entries.filter(
    (report) => report.promptOperations.length,
  ).length,
  modulesWithUiSlots: entries.filter((report) => report.uiSlots.length).length,
  modulesWithSkillEvidence: entries.filter(
    (report) =>
      report.skillDefinitions.length ||
      report.skillProviders.length ||
      report.packagedSkills.length ||
      report.skillRoots.length,
  ).length,
  errors,
  modulesWithUnresolved: entries.filter((report) => report.unresolved.length)
    .length,
  clientGraphContainsClassifier: html.includes('@plutocrown/dsh-plugin-classifier'),
};
await fs.mkdir(new URL('../outputs/', import.meta.url), { recursive: true });
await fs.writeFile(
  new URL('../outputs/full-audit.json', import.meta.url),
  JSON.stringify({ catalog, reports, summary }, null, 2),
);
console.log(JSON.stringify(summary, null, 2));
