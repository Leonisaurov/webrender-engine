import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const artifacts = new URL('./artifacts/', import.meta.url).pathname;
const viewports = [
  { name: 'desktop', reference: 'reference-desktop.png', engine: 'engine-desktop.png' },
  { name: 'mobile', reference: 'reference-mobile.png', engine: 'engine-mobile.png' },
];
const report = { generatedAt: new Date().toISOString(), viewports: {} };
for (const viewport of viewports) {
  const reference = PNG.sync.read(readFileSync(`${artifacts}/${viewport.reference}`));
  const engine = PNG.sync.read(readFileSync(`${artifacts}/${viewport.engine}`));
  if (reference.width !== engine.width || reference.height !== engine.height) throw new Error(`Dimensiones distintas en ${viewport.name}`);
  const { width, height } = reference;
  const diff = new Uint8ClampedArray(width * height * 4);
  const changed = pixelmatch(reference.data, engine.data, diff, width, height, { threshold: 0.12, includeAA: true });
  let absoluteError = 0;
  const regions = Array.from({ length: 9 }, () => ({ changed: 0, total: 0 }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) absoluteError += Math.abs(reference.data[index + channel] - engine.data[index + channel]);
      const delta = Math.max(Math.abs(reference.data[index] - engine.data[index]), Math.abs(reference.data[index + 1] - engine.data[index + 1]), Math.abs(reference.data[index + 2] - engine.data[index + 2]));
      if (delta > 12) regions[Math.floor(y / (height / 3)) * 3 + Math.floor(x / (width / 3))].changed++;
      regions[Math.floor(y / (height / 3)) * 3 + Math.floor(x / (width / 3))].total++;
    }
  }
  const visual = new PNG({ width, height });
  for (let index = 0; index < diff.length; index += 4) {
    const changedPixel = Math.max(Math.abs(reference.data[index] - engine.data[index]), Math.abs(reference.data[index + 1] - engine.data[index + 1]), Math.abs(reference.data[index + 2] - engine.data[index + 2])) > 12;
    visual.data[index] = changedPixel ? 255 : reference.data[index];
    visual.data[index + 1] = changedPixel ? 40 : reference.data[index + 1];
    visual.data[index + 2] = changedPixel ? 170 : reference.data[index + 2];
    visual.data[index + 3] = 255;
  }
  writeFileSync(`${artifacts}/diff-${viewport.name}.png`, PNG.sync.write(visual));
  report.viewports[viewport.name] = {
    width, height,
    changedPixels: changed,
    changedRatio: changed / (width * height),
    meanAbsoluteError: absoluteError / (width * height * 3),
    regions: regions.map((region, index) => ({ row: Math.floor(index / 3) + 1, column: index % 3 + 1, changedRatio: region.changed / region.total })),
  };
}
writeFileSync(`${artifacts}/visual-metrics.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
