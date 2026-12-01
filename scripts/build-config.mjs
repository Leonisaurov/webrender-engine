// Configuración compartida del build (esbuild).
// El proyecto es HTML estático: no hay servidor de aplicación, solo archivos
// que cualquier hosting estático puede servir.

export const buildOptions = {
  entryPoints: ['src/ui/app.ts'],
  bundle: true,
  format: 'esm',
  target: ['es2020'],
  platform: 'browser',
  outdir: 'dist/assets',
  entryNames: 'app',
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  splitting: true,
  sourcemap: true,
  logLevel: 'info',
  loader: {
    '.wasm': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.svg': 'file',
  },
};
