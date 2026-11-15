// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { z } from 'zod';
import path from 'node:path';
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { CAL_DIR, ttsHomeDir } from './paths.js';
export { CAL_DIR, ttsHomeDir };

// Host settings are shared by the remaining speech services.
export const SETTINGS_FILE = path.join(CAL_DIR, 'settings.json');

const textSetting = z.string().optional().catch(undefined);
const serviceSchemas = {
  breeze: z.object({ baseUrl: textSetting }),
  cosy: z.object({ baseUrl: textSetting }),
  index: z.object({ baseUrl: textSetting }),
  cloud: z.object({
    apiKey: z.string().catch('').optional(),
    projectId: z.string().catch('').optional(),
  }),
};
const recordSchema = z.record(z.string(), z.unknown()).catch({});
function readHostSettings() {
  try {
    return recordSchema.parse(
      JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')),
    );
  } catch {
    return {};
  }
}
export function loadHostServiceSettings(
  service: keyof typeof serviceSchemas,
) {
  const values = serviceSchemas[service]
    .catch({})
    .parse(readHostSettings()[service]);
  return Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      if (!value?.trim()) return [];
      const normalized =
        key === 'baseUrl'
          ? value.trim().replace(/\/+$/, '')
          : service === 'cloud'
            ? value.trim()
            : value;
      return [
        [key, key === 'projectId' ? normalized.slice(0, 200) : normalized],
      ];
    }),
  );
}
export function saveHostServiceSettings(
  service: keyof typeof serviceSchemas,
  patch: unknown,
) {
  const values = serviceSchemas[service].catch({}).parse(patch);
  const data = readHostSettings();
  const next = { ...recordSchema.parse(data[service]) };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const normalized =
      key === 'baseUrl' ? value.trim().replace(/\/+$/, '') : value.trim();
    if (normalized === '') delete next[key];
    else
      next[key] =
        key === 'projectId' ? normalized.slice(0, 200) : normalized;
  }
  data.version = 1;
  data[service] = next;
  try {
    mkdirSync(CAL_DIR, { recursive: true });
    writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2));
  } catch {
    /* Best-effort persistence; the caller retains its in-memory settings. */
  }
  return next;
}
export const HOST_COSY_KEYS = ['baseUrl'];
export const loadHostCosySettings = () => loadHostServiceSettings('cosy');
export const saveHostCosySettings = (patch: unknown) =>
  saveHostServiceSettings('cosy', patch);
export const HOST_INDEX_KEYS = ['baseUrl'];
export const loadHostIndexSettings = () =>
  loadHostServiceSettings('index');
export const saveHostIndexSettings = (patch: unknown) =>
  saveHostServiceSettings('index', patch);
