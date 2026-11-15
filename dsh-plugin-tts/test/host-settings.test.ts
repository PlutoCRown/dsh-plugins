import { expect, test } from 'bun:test';
import { directory } from './environment.js';
import { readFile, writeFile } from 'node:fs/promises';

const settings = await import('../src/store.js');
const cloud = await import('../src/cloud.js');
if (!settings.SETTINGS_FILE.startsWith(directory + '/'))
  throw new Error(
    'TTS tests must use the temporary configuration directory',
  );

test('editing a TTS service preserves other providers and extensions; clearing a field removes it', async () => {
  await writeFile(
    settings.SETTINGS_FILE,
    JSON.stringify({
      version: 1,
      extra: { retained: true },
      index: {
        baseUrl: 'http://localhost:8000/',
        extension: true,
      },
      cloud: { apiKey: 'fixture-private-key', projectId: 'old-project' },
    }),
  );
  settings.saveHostIndexSettings({ baseUrl: ' http://localhost:8100/ ' });
  cloud.saveHostCloudSettings({ projectId: ' new-project ' });
  settings.saveHostCosySettings({ baseUrl: ' http://localhost:8080/// ' });
  const saved = JSON.parse(await readFile(settings.SETTINGS_FILE, 'utf8'));
  expect(saved.extra).toEqual({ retained: true });
  expect(saved.index).toEqual({
    baseUrl: 'http://localhost:8100',
    extension: true,
  });
  expect(cloud.loadHostCloudSettings()).toEqual({
    apiKey: 'fixture-private-key',
    projectId: 'new-project',
  });
  expect(settings.loadHostCosySettings()).toEqual({
    baseUrl: 'http://localhost:8080',
  });
  cloud.saveHostCloudSettings({ apiKey: '' });
  expect(cloud.loadHostCloudSettings()).toEqual({
    projectId: 'new-project',
  });
});

test('malformed optional provider fields cannot hide valid settings in another provider', async () => {
  await writeFile(
    settings.SETTINGS_FILE,
    JSON.stringify({
      index: [],
      cosy: { baseUrl: 123 },
      cloud: { apiKey: 'fixture', projectId: false },
    }),
  );
  expect(settings.loadHostIndexSettings()).toEqual({});
  expect(settings.loadHostCosySettings()).toEqual({});
  expect(cloud.loadHostCloudSettings()).toEqual({ apiKey: 'fixture' });
  settings.saveHostIndexSettings({ baseUrl: 'http://localhost:9000' });
  expect(cloud.loadHostCloudSettings()).toEqual({ apiKey: 'fixture' });
});
