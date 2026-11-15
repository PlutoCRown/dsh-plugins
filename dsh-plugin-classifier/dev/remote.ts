// Developer-only client for the same authenticated Remote used by DSH's own UI.
// Credentials are supplied by the launch environment and are never persisted.
import { connect } from './session.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const { call } = await connect();
const endpoint = process.argv[2] ?? 'pluginInventory/list';
const args: unknown = process.argv[3] ? JSON.parse(process.argv[3]) : {};
if (!isRecord(args)) throw new Error('Remote arguments must be a JSON object.');
const value = await call<unknown>(endpoint, args);
if (
  process.env.DSH_SUMMARY === '1' &&
  isRecord(value) &&
  Array.isArray(value.entries)
) {
  console.log(
    JSON.stringify(
      {
        ok: true,
        entries: value.entries.length,
        presets: Array.isArray(value.agentPresets)
          ? value.agentPresets.length
          : undefined,
        audit: value.entries.filter(
          (entry: unknown) =>
            isRecord(entry) &&
            entry.moduleName === '@plutocrown/dsh-plugin-classifier',
        ),
      },
      null,
      2,
    ),
  );
} else console.log(JSON.stringify({ ok: true, value }, null, 2));
