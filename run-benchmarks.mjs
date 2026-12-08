import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const [mode] = process.argv.slice(2);
if (mode && !['--preflight', '--first'].includes(mode)) {
  throw new Error('Usage: node run-benchmarks.mjs [--preflight|--first]');
}
const { schedule } = JSON.parse(readFileSync('audit-schedule.json', 'utf8'));
if (schedule.length !== 90 || new Set(schedule.map(entry => entry.outputFile)).size !== 90) {
  throw new Error('Expected 90 distinct primary audit conditions');
}
const lighthouse = '../node_modules/lighthouse/cli/index.js';
const flags = [
  '--output=json', '--only-categories=performance', '--form-factor=mobile',
  '--throttling-method=simulate', '--throttling.cpuSlowdownMultiplier=4',
  '--throttling.rttMs=150', '--throttling.throughputKbps=1638.4',
  '--chrome-flags=--headless', '--quiet',
];

function validateReport(reportPath, entry) {
  const data = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (data.runtimeError) throw new Error(data.runtimeError.code ?? 'Lighthouse runtime error');
  const lcp = data.audits['largest-contentful-paint'];
  const cls = data.audits['cumulative-layout-shift'];
  if (!Number.isFinite(lcp?.numericValue) || lcp.numericValue <= 0 ||
      !Number.isFinite(cls?.numericValue) || cls.numericValue < 0 ||
      lcp.numericUnit !== 'millisecond' || cls.numericUnit !== 'unitless') {
    throw new Error('Missing or invalid LCP or CLS metric');
  }
  const config = data.configSettings;
  const throttle = config.throttling;
  if (data.finalDisplayedUrl !== entry.url || config.formFactor !== 'mobile' ||
      config.throttlingMethod !== 'simulate' || throttle.rttMs !== 150 ||
      throttle.throughputKbps !== 1638.4 || throttle.cpuSlowdownMultiplier !== 4) {
    throw new Error('Page or Lighthouse settings differ from the protocol');
  }
  const hero = data.audits['lcp-breakdown-insight']?.details?.items?.find(item =>
    item.type === 'node' && item.selector?.endsWith('figure.hero > img'));
  if (!hero?.snippet?.includes(`src="${entry.assetPath}"`)) {
    throw new Error('The expected image was not the LCP element');
  }
}

for (const entry of schedule) {
  const pageUrl = new URL(entry.url);
  if (pageUrl.origin !== 'http://127.0.0.1:18887') throw new Error('Expected the local benchmark server');
  const page = await fetch(pageUrl, { signal: AbortSignal.timeout(5000) });
  const html = await page.text();
  if (!page.ok || !html.includes(`src="${entry.assetPath}"`)) {
    throw new Error(`Incorrect hero at ${entry.url}`);
  }
  const asset = await fetch(new URL(entry.assetPath, pageUrl), { signal: AbortSignal.timeout(5000) });
  if (!asset.ok || Number(asset.headers.get('content-length')) !== entry.bytes ||
      !asset.headers.get('content-type')?.startsWith('image/')) {
    throw new Error(`Wrong or missing asset at ${entry.assetPath}`);
  }
  await asset.body?.cancel();
}
console.log('Verified HTTP, intended hero and image byte count for all 90 pages');
if (mode === '--preflight') process.exit(0);

mkdirSync('lighthouse-runs/failed', { recursive: true });
const selected = mode === '--first' ? schedule.slice(0, 1) : schedule;
for (const [position, entry] of selected.entries()) {
  if (existsSync(entry.outputFile)) {
    validateReport(entry.outputFile, entry);
    console.log(`${position + 1}/90 already verified: ${entry.id}.${entry.format}`);
    continue;
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const failedPrefix = `lighthouse-runs/failed/${entry.id}-${entry.format}-${Date.now()}-${attempt}`;
    const pending = `${failedPrefix}.json`;
    try {
      execFileSync(process.execPath, [lighthouse, entry.url, ...flags, `--output-path=${pending}`], {
        stdio: 'pipe', timeout: 60_000,
      });
      validateReport(pending, entry);
      renameSync(pending, entry.outputFile);
      console.log(`${position + 1}/90 verified: ${entry.id}.${entry.format}`);
      break;
    } catch (error) {
      writeFileSync(`${failedPrefix}.log`, `${error.message}\n${error.stderr ?? ''}\n`);
      console.error(`Attempt ${attempt} failed for ${entry.id}.${entry.format}: ${error.message}`);
      if (attempt === 2) throw error;
    }
  }
}
