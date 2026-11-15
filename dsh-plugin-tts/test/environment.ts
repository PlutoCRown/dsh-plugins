import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Imported before any Host module: their configuration paths are cached at module load.
export const directory = mkdtempSync(
  join(tmpdir(), 'tts-isolated-tests-'),
);
process.env.DSH_TTS_HOME = directory;
process.once('exit', () =>
  rmSync(directory, { recursive: true, force: true }),
);
