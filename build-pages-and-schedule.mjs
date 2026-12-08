import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [runDirectory] = process.argv.slice(2);
if (!/^encoded\/run-[A-Za-z0-9]+$/.test(runDirectory ?? '')) {
  throw new Error('Usage: node build-pages-and-schedule.mjs encoded/run-XXXXXX');
}
const template = readFileSync('index.html', 'utf8');
const hero = /(<figure[^>]*class=["']hero["'][^>]*>\s*<img[^>]*src=["'])([^"']+)(["'])/i;
if (!hero.test(template)) throw new Error('Could not find the image inside the hero figure');

const encodingReport = JSON.parse(readFileSync(`${runDirectory}/encoding-report.json`, 'utf8'));
if (encodingReport.mode !== 'ssim-matched' || encodingReport.results.length !== 90) {
  throw new Error('The main study requires the completed 30-image SSIM-matched run');
}
const encoded = new Map(encodingReport.results.map(row => [row.filename, row]));
const index = JSON.parse(readFileSync('asset-manifest.json', 'utf8'));
if (index.length !== 30 || new Set(index.map(row => row.id)).size !== 30) {
  throw new Error('Expected 30 distinct product IDs in the manifest');
}

const seed = 42;
let state = seed;
function random() {
  let n = state += 0x6D2B79F5;
  n = Math.imul(n ^ n >>> 15, n | 1);
  n ^= n + Math.imul(n ^ n >>> 7, n | 61);
  return ((n ^ n >>> 14) >>> 0) / 4294967296;
}

const schedule = [];
for (const { id } of index) {
  if (!/^prod-\d{2}$/.test(id)) throw new Error(`Unexpected product ID: ${id}`);
  const formats = ['jpg', 'webp', 'avif'];
  for (let position = formats.length - 1; position > 0; position--) {
    const swap = Math.floor(random() * (position + 1));
    [formats[position], formats[swap]] = [formats[swap], formats[position]];
  }
  for (const format of formats) {
    const filename = `${id}.${format}`;
    const assetPath = `/${runDirectory}/${filename}`;
    const result = encoded.get(filename);
    if (!result || !existsSync(`.${assetPath}`)) throw new Error(`Missing variant: ${filename}`);
    const pageFile = `pages/${id}-${format}.html`;
    schedule.push({
      id, format, assetPath, pageFile,
      url: `http://127.0.0.1:18887/${pageFile}`,
      outputFile: `lighthouse-runs/${id}-${format}.json`,
      bytes: result.bytes, ssim: result.ssim,
    });
  }
}

mkdirSync('pages', { recursive: true });
for (const { pageFile, assetPath } of schedule) {
  const page = template.replace(hero, (_match, before, _previous, after) => before + assetPath + after);
  writeFileSync(pageFile, page);
}
writeFileSync('audit-schedule.json', JSON.stringify({ seed, runDirectory, schedule }, null, 2) + '\n');
console.log(`Prepared ${schedule.length} pages in seeded order (seed ${seed})`);
