# Compatibilidad Lua

## Corpus diferencial

La batería se tomó de `Leonisaurov/seis-tonos`, revisión `4dc51d7`, y se conserva bajo MIT en `src/engine/lua/vendor/seis-tonos/tests/lua-cases.mjs`. Ejecuta fuente Lua contra el intérprete vendorizado y un binario Lua oficial 5.4:

```sh
LUA_BIN=/ruta/a/lua-5.4.9/src/lua npm run test:lua-differential
```

Resultado medido con Lua 5.4.9: **224/228 casos aprobados; 4 omitidos** por dos discrepancias de validación estática (`goto` sobre un local y escritura de `<const>`) y dos límites de recursión del intérprete AST. Se reactivaron nueve casos que upstream marcaba `translator-only` y coincidían con la CLI oficial. Este corpus mide Seis Tonos, no la VM Wasm web. `tests/lua-runtime.mjs` verifica directamente el runtime oficial, incluidos handles DOM, corrutinas, `<const>`, el allocator y el hook. El corpus no prueba el 100 % de Lua 5.4 ni todas las bibliotecas estándar. CI fija el tarball 5.4.9 con SHA-256.

## Pruebas de integración Aurora

`npm run test:lua-runtime` prueba semántica y bindings aislados sobre PUC Lua 5.4.9/Wasm. `npm test` carga HTML real con scripts inline Lua de ambos MIME, evento DOM y JavaScript desactivado. La demo externa está en `public/target/lua-polyglot.html`.

## Cobertura pendiente

La VM Wasm compara 222/228 casos: los seis omitidos se rechazan deliberadamente por bibliotecas privilegiadas (`os`, `load`, `collectgarbage`) o presupuesto de instrucciones. El intérprete AST auxiliar compara 224/228 y omite cuatro por limitaciones estáticas y de recursión. Ninguno de estos porcentajes equivale a conformidad completa.

Siguen faltando pruebas profundas de GC/tablas débiles, llamadas C bloqueantes, costo adversarial de bibliotecas seguras, mapas de fuente y referencias explícitas entre runtimes. Scripts clásicos `async`/`defer`, módulos Lua estáticos y navegación tienen suites dedicadas, aunque sus variantes dinámicas, módulos ES y combinaciones exhaustivas siguen fuera de alcance. Reporta siempre porcentajes y omisiones junto a cada corpus; no uses “Lua 5.4 completo”.
