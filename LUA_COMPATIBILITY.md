# Compatibilidad Lua

## Corpus diferencial

La batería base se tomó de `Leonisaurov/seis-tonos`, revisión `4dc51d7`, y se conserva bajo MIT en `src/engine/lua/vendor/seis-tonos/tests/lua-cases.mjs`. Ejecuta fuente Lua contra el intérprete vendorizado y un binario Lua oficial 5.4:

```sh
LUA_BIN=/ruta/a/lua-5.4.9/src/lua npm run test:lua-differential
```

Resultado medido con Lua 5.4.9: **224/228 casos aprobados; 4 omitidos** por dos discrepancias de validación estática (`goto` sobre un local y escritura de `<const>`) y dos límites de recursión del intérprete AST. Se reactivaron nueve casos que upstream marcaba `translator-only` y coincidían con la CLI oficial. Este corpus mide Seis Tonos, no la VM Wasm web. `tests/lua-runtime.mjs` verifica directamente el runtime oficial, incluidos handles DOM, corrutinas, `<const>`, el allocator y el hook. El corpus no prueba el 100 % de Lua 5.4 ni todas las bibliotecas estándar. CI fija el tarball 5.4.9 con SHA-256.

## Pruebas de integración Aurora

`npm run test:lua-runtime` prueba semántica y bindings aislados sobre PUC Lua 5.4.9/Wasm. `npm test` carga HTML real con scripts inline Lua de ambos MIME, evento DOM y JavaScript desactivado. La demo externa está en `public/target/lua-polyglot.html`.

## Cobertura pendiente

La VM Wasm compara los 228 casos base más cuatro casos suplementarios en `tests/lua-wasm-cases.mjs`. En la corrida con PUC Lua 5.4.9 dio **226/226 aprobados, con seis omisiones deliberadas**: `os.time y os.date`, `os.clock y difftime` (no se expone `os`); `load`, `load error de sintaxis` (se deshabilitó la carga dinámica); `bucle de tres millones` (presupuesto de 250.000 instrucciones); y `aplazado: hilo muerto que nadie cierra no cierra nada` (no se expone `collectgarbage`). Los cuatro casos suplementarios cubren bytes que no son UTF-8, enteros exactos frente a flotantes por encima de 2^53, upvalues mutables compartidos por cierres hermanos y el metamétodo `__pairs`. El intérprete AST auxiliar compara por separado los 228 casos base: 224/228 aprobados y cuatro omitidos por limitaciones estáticas y de recursión. Ninguno de estos porcentajes equivale a conformidad completa.

Siguen faltando pruebas profundas de GC/tablas débiles, llamadas C bloqueantes, costo adversarial de bibliotecas seguras, mapas de fuente y referencias explícitas entre runtimes. Se omiten deliberadamente pruebas diferenciales de temporización de finalizadores `__gc` y barrido de tablas débiles: `collectgarbage` está retirado del entorno web y el momento de la recolección automática no es estable. Scripts clásicos `async`/`defer`, módulos Lua estáticos y navegación tienen suites dedicadas, aunque sus variantes dinámicas, módulos ES y combinaciones exhaustivas siguen fuera de alcance. Reporta siempre porcentajes y omisiones junto a cada corpus; no uses “Lua 5.4 completo”.
