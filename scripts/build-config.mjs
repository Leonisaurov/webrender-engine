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
  // Un único JS evita fallos del preview al solicitar los chunks dinámicos
  // por separado; este motor cabe cómodamente en un bundle estático.
  splitting: false,
  sourcemap: true,
  logLevel: 'info',
  loader: {
    '.wasm': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.svg': 'file',
  },
};

const qualificationBuild = process.env.AURORA_JS1D_QUALIFICATION_BUILD === '1';
const requestedRoute = process.env.AURORA_JS1D_QUALIFICATION_ROUTE;
if (requestedRoute && !qualificationBuild) {
  throw new Error('AURORA_JS1D_QUALIFICATION_ROUTE requires AURORA_JS1D_QUALIFICATION_BUILD=1');
}
if (requestedRoute && requestedRoute !== 'legacy' && requestedRoute !== 'shared') {
  throw new Error(`Unsupported JS-1D qualification route: ${requestedRoute}`);
}
buildOptions.define = {
  __AURORA_JS1D_QUALIFICATION_BUILD__: qualificationBuild ? 'true' : 'false',
  __AURORA_JS1D_QUALIFICATION_ROUTE__: JSON.stringify(qualificationBuild ? (requestedRoute ?? 'shared') : 'shared'),
};
