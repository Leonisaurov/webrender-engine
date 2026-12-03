// Run full descendant-by-descendant geometry measurements at responsive breakpoints.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const script = fileURLToPath(new URL('./geometry-audit.mjs', import.meta.url));
const matrix = [
  [1440, 900], // desktop
  [1024, 768], // laptop / compact desktop
  [768, 1024], // tablet portrait
  [414, 896], // large phone
  [375, 812], // compact phone
];

for (const [width, height] of matrix) {
  console.log(`\n=== Auditoría geométrica ${width}x${height} ===`);
  const result = spawnSync(process.execPath, [script], {
    cwd: path.resolve(path.dirname(script), '..'),
    env: { ...process.env, AURORA_VW: String(width), AURORA_VH: String(height) },
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
