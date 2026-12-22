import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const dir = fileURLToPath(new URL('.', import.meta.url));
const app = path.resolve(dir, '../../business-app');
const result = await build({
  absWorkingDir: dir,
  entryPoints: ['studio.jsx'],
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
        b.onResolve(
          {
            filter:
              /^(next\/(link|navigation)|\.\/(studio|construction)-actions)$/,
          },
          () => ({ path: path.join(dir, 'navigation.jsx') }),
        );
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
