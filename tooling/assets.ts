import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { transform } from '@svgr/core';
import type { BunPlugin } from 'bun';

/** Keep SVG source files editable while sharing DSH's React instance at runtime. */
export function svgComponents(): BunPlugin {
  return {
    name: 'svg-react-components',
    setup(builder) {
      builder.onResolve(
        { filter: /\.svg\?react$/ },
        ({ path, resolveDir }) => ({
          path: resolve(resolveDir, path.slice(0, -'?react'.length)),
          namespace: 'svg-react',
        }),
      );
      builder.onLoad(
        { filter: /\.svg$/, namespace: 'svg-react' },
        async ({ path }) => ({
          contents: await transform(
            await readFile(path, 'utf8'),
            {
              plugins: ['@svgr/plugin-jsx'],
              jsxRuntime: 'classic',
              expandProps: 'end',
              svgo: false,
              prettier: false,
            },
            { componentName: 'SvgIcon', filePath: path },
          ),
          loader: 'jsx',
          resolveDir: dirname(path),
        }),
      );
    },
  };
}
