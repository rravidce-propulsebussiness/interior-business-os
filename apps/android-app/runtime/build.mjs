import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const dir = fileURLToPath(new URL('.', import.meta.url));
const app = path.resolve(dir, '../../business-app');
const appRequire = createRequire(path.join(app, 'package.json'));
const tailwind = appRequire('@tailwindcss/postcss');
const postcss = createRequire(appRequire.resolve('@tailwindcss/postcss'))(
  'postcss',
);
const result = await build({
  absWorkingDir: dir,
  alias: {
    '@dash': path.join(app, 'src/app/dashboard'),
    '@': path.join(app, 'src'),
  },
  entryPoints: ['studio.jsx', 'workspace.jsx'],
  outdir: '../hybrid/build/generated/runtime/studio',
  platform: 'browser',
  target: 'chrome100',
  jsx: 'automatic',
  bundle: true,
  minify: true,
  metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: [path.join(app, 'node_modules')],
  loader: { '.jpg': 'dataurl' },
  plugins: [
    {
      name: 'android',
      setup(b) {
        b.onResolve({ filter: /^next\/image$/ }, () => ({
          path: path.join(dir, 'image.jsx'),
        }));
        b.onResolve(
          {
            filter:
              /^(next\/(link|navigation)|\.\/(studio|construction)-actions)$/,
          },
          () => ({ path: path.join(dir, 'navigation.jsx') }),
        );
        b.onResolve(
          {
            filter:
              /(^|\/)([a-z-]+-)?actions$|(?:quick-add|project-quotation-link)-action$|realtime-refresh$/,
          },
          () => ({ path: path.join(dir, 'server-actions.js') }),
        );
        b.onLoad({ filter: /\/globals\.css$/ }, async ({ path: file }) => {
          const result = await postcss([tailwind({ base: app })]).process(
            await readFile(file, 'utf8'),
            { from: file },
          );
          return {
            loader: 'css',
            resolveDir: path.dirname(file),
            contents: result.css,
          };
        });
        b.onLoad(
          { filter: /\/(clean-create|studio)\.css$/ },
          async ({ path: file }) => ({
            loader: 'css',
            resolveDir: dir,
            contents: (await readFile(file, 'utf8')).replaceAll(
              /https:\/\/images\.unsplash\.com\/photo-1756435292384-1bf32eff7baf[^']*/g,
              './landing.jpg',
            ),
          }),
        );
      },
    },
  ],
});
for (const input of Object.keys(result.metafile.inputs)) {
  if (
    /(\/next\/dist\/|server-only|\/database\/src\/|\/api\/|\/studio-actions\.ts|\/construction-actions\.ts)/.test(
      input,
    )
  )
    throw Error('Server dependency in Android: ' + input);
}
