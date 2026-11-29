// Builds the single-file page from the tested engine (src/*.js) and the template.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const here = new URL('..', import.meta.url).pathname;
const strip = (f) => readFileSync(here + 'src/' + f, 'utf8')
  .split('\n')
  .filter((l) => !/^import\s/.test(l))
  .map((l) => l.replace(/^export\s+/, ''))
  .join('\n');
const engine = ['format.js', 'parse.js', 'facing.js'].map(strip).join('\n');
const tpl = readFileSync(here + 'web/template.html', 'utf8');
if (!tpl.includes('/*ENGINE*/')) throw new Error('template missing engine slot');
const artifact = tpl.replace('/*ENGINE*/', () => engine).replace('<!--DOWNLOAD_BUTTON-->', '').replace(/\/\*DL_START\*\/[\s\S]*?\/\*DL_END\*\//, '');
const dl = `<button type="button" id="dlBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>
            Download
          </button>`;
const standaloneBody = tpl.replace('/*ENGINE*/', () => engine)
  .replace('/*CAN_DOWNLOAD*/false', 'true')
  .replace('<!--DOWNLOAD_BUTTON-->', () => dl);
const standalone = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n${standaloneBody.replace('<div class="app">', '</head>\n<body>\n<div class="app">')}\n</body>\n</html>\n`;
// dist/ is the GitHub Pages site; preview/ is the single-file build for a
// Claude preview page (no Download button, since that viewer can't save files).
mkdirSync(here + 'dist', { recursive: true });
mkdirSync(here + 'preview', { recursive: true });
writeFileSync(here + 'dist/index.html', standalone);
writeFileSync(here + 'preview/face-program-generator.html', artifact);
console.log('artifact', artifact.length, 'standalone', standalone.length);
