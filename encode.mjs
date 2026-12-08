import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ssim } from 'ssim.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const width = 1200;
const height = 900;
const minimumSsim = 0.90;
const similarityTolerance = 0.01;
const jpegQuality = 80;
const encoders = {
  jpg: (image, quality) => image.jpeg({ quality, chromaSubsampling: '4:2:0' }),
  webp: (image, quality) => image.webp({ quality, effort: 4 }),
  avif: (image, quality) => image.avif({ quality, effort: 4, chromaSubsampling: '4:2:0' }),
};

async function pixels(buffer) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height || info.channels !== 4) {
    throw new Error('Unexpected decoded geometry or pixel format');
  }
  return { data, width, height };
}

async function encode(master, reference, format, quality) {
  const buffer = await encoders[format](sharp(master), quality).toBuffer();
  const score = ssim(reference, await pixels(buffer), { downsample: false }).mssim;
  if (!Number.isFinite(score)) throw new Error('Similarity score is invalid');
  return { buffer, quality, score };
}

async function matchQuality(master, reference, format, jpegScore) {
  const floor = Math.max(minimumSsim, jpegScore - similarityTolerance);
  const ceiling = jpegScore + similarityTolerance;
  const acceptable = [];
  let lower = 1;
  let upper = 100;
  while (lower <= upper) {
    const quality = Math.floor((lower + upper) / 2);
    const candidate = await encode(master, reference, format, quality);
    if (candidate.score >= floor) {
      if (candidate.score <= ceiling) acceptable.push(candidate);
      upper = quality - 1;
    } else {
      lower = quality + 1;
    }
  }
  const match = acceptable.sort((a, b) => a.buffer.length - b.buffer.length)[0];
  if (!match) throw new Error(`${format} search did not find an SSIM match; inspect during the pilot`);
  return match;
}

async function convert(asset, outputDirectory, fixedQuality) {
  const source = await readFile(join(root, asset.file));
  const hash = createHash('sha256').update(source).digest('hex');
  if (asset.sha256 && hash !== asset.sha256) throw new Error('Original JPEG checksum mismatch');
  const metadata = await sharp(source).metadata();
  if (metadata.format !== 'jpeg' || metadata.width !== asset.width || metadata.height !== asset.height) {
    throw new Error('Original JPEG does not match the catalog');
  }
  const master = await sharp(source).autoOrient().toColourspace('srgb')
    .resize(width, height, { fit: 'contain', background: '#f0f2f4' })
    .png().toBuffer();
  const reference = await pixels(master);
  const jpeg = await encode(master, reference, 'jpg', jpegQuality);
  if (!fixedQuality && jpeg.score < minimumSsim) throw new Error('JPEG baseline falls below the proposed SSIM floor');
  const webp = fixedQuality
    ? await encode(master, reference, 'webp', jpegQuality)
    : await matchQuality(master, reference, 'webp', jpeg.score);
  const avif = fixedQuality
    ? await encode(master, reference, 'avif', jpegQuality)
    : await matchQuality(master, reference, 'avif', jpeg.score);
  const report = [];
  for (const [format, variant] of Object.entries({ jpg: jpeg, webp, avif })) {
    const filename = `${asset.id}.${format}`;
    await writeFile(join(outputDirectory, filename), variant.buffer);
    report.push({ id: asset.id, sourceSha256: hash, filename, width, height,
      quality: variant.quality, ssim: variant.score, bytes: variant.buffer.length });
  }
  return report;
}

const args = process.argv.slice(2);
const fixedQuality = args.includes('--quality80');
const requestedIds = args.filter(arg => arg !== '--quality80');
if (!requestedIds.length) throw new Error('Pass image IDs (for example prod-01) or --all. Add --quality80 for the setup test.');
const manifest = JSON.parse(await readFile(join(root, 'asset-manifest.json'), 'utf8'));
const ids = requestedIds.length === 1 && requestedIds[0] === '--all'
  ? manifest.map(asset => asset.id) : [...new Set(requestedIds)];
const assets = ids.map(id => {
  const asset = manifest.find(entry => entry.id === id);
  if (!asset) throw new Error(`Unknown asset ID: ${id}`);
  return asset;
});

const runs = join(root, 'encoded');
await mkdir(runs, { recursive: true });
const outputDirectory = await mkdtemp(join(runs, 'run-'));
const results = [];
try {
  for (const asset of assets) {
    try {
      results.push(...await convert(asset, outputDirectory, fixedQuality));
    } catch (error) {
      throw new Error(`${asset.id}: ${error.message}`, { cause: error });
    }
  }
  await writeFile(join(outputDirectory, 'encoding-report.json'), JSON.stringify({
    node: process.version, sharp: sharp.versions, mode: fixedQuality ? 'fixed-quality-80' : 'ssim-matched',
    minimumSsim, similarityTolerance, results,
  }, null, 2) + '\n');
} catch (error) {
  await rm(outputDirectory, { recursive: true, force: true });
  throw error;
}
console.log(`Encoded ${assets.length} source image(s) in ${outputDirectory}`);
