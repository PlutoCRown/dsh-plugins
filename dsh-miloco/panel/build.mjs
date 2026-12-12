// Run in the managed release's web/ directory. No changes to the official
// checkout and no dashboard bootstrap, API client, credentials or scenes.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const requireWeb = createRequire(resolve('package.json'));
const { build } = await import(
  pathToFileURL(
    requireWeb
      .resolve('vite/package.json')
      .replace(/package\.json$/, 'dist/node/index.js'),
  ).href
);
const entry = resolve('src/dsh-device-view.js');
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'silent',
  resolve: { alias: { '@': resolve('src') } },
  esbuild: { jsx: 'automatic' },
  plugins: [
    {
      name: 'dsh-device-view',
      enforce: 'pre',
      resolveId(id) {
        if (id === entry) return entry;
        if (id === resolve('src/api')) return '\0no-api';
      },
      load(id) {
        if (id === '\0no-api')
          return 'export const triggerScene = () => Promise.reject()';
        if (id === entry)
          return `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import i18n from 'i18next';
        import { initReactI18next } from 'react-i18next';
        import zh from '@/i18n/locales/zh/devices.json';
        import en from '@/i18n/locales/en/devices.json';
        import { DevicesByRoom } from '@/components/DevicesByRoom';
        import css from '@/styles/theme.css?inline';
        const style = document.createElement('style');
        // The sandbox uses system fonts and has no network access.
        style.textContent = css.replace(/@font-face[^{]*[{][^}]*[}]/g, '');
        document.head.append(style);
        const { devices, lang } = JSON.parse(document.getElementById('data').textContent);
        i18n.use(initReactI18next).init({
          lng: lang, resources: { zh: { translation: zh }, en: { translation: en } },
          interpolation: { escapeValue: false }
        });
        function View() {
          React.useEffect(() => { parent.postMessage('miloco-devices-ready', '*'); }, []);
          return React.createElement(DevicesByRoom, { devices, scenes: [], onChanged() {} });
        }
        createRoot(document.getElementById('root')).render(React.createElement(View));
      `;
      },
    },
  ],
  build: {
    write: false,
    rollupOptions: {
      input: entry,
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
});
const script = result.output.find(
  (item) => item.type === 'chunk' && item.isEntry,
);
if (!script) throw new Error('Missing official device component');
process.stdout.write(script.code);
