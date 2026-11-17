/**
 * 前端构建 —— esbuild 一把梭。
 * 产物：ui/dist/app.js + ui/dist/app.css + ui/dist/index.html
 *
 * 为什么自己拼 index.html：v0 是一个 24000 行的巨无霸 HTML，
 * 这里刻意只留一个挂载点，所有逻辑在 JS 里。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outdir = join(here, 'dist');

await mkdir(outdir, { recursive: true });

await build({
  entryPoints: [join(here, 'src', 'main.jsx')],
  bundle: true,
  outfile: join(outdir, 'app.js'),
  platform: 'browser',
  format: 'iife',
  target: ['chrome110'],
  jsx: 'automatic',
  minify: true,
  sourcemap: false,
  /* 中文不转 \uXXXX：产物小一点，出问题时也好搜 */
  charset: 'utf8',
  loader: { '.js': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
});

const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>小鱼Agent</title>
    <link rel="stylesheet" href="./app.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="./app.js"></script>
  </body>
</html>
`;

await writeFile(join(outdir, 'index.html'), html, 'utf8');

console.log('前端构建完成 → ui/dist/{app.js,app.css,index.html}');
