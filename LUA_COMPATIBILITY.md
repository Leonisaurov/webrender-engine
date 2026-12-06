# Compatibilidad Lua

## Corpus diferencial

La batería se tomó de `Leonisaurov/seis-tonos`, revisión `4dc51d7`, y se conserva bajo MIT en `src/engine/lua/vendor/seis-tonos/tests/lua-cases.mjs`. Ejecuta fuente Lua contra el intérprete vendorizado y un binario Lua oficial 5.4:

```sh
LUA_BIN=/ruta/a/lua-5.4.9/src/lua npm run test:lua-differential
```

Resultado medido con Lua 5.4.9: **215/228 casos aprobados; 13 omitidos por upstream** porque verifican solo el traductor JavaScript de Seis Tonos. El corpus no prueba el 100 % de Lua 5.4 ni todas las bibliotecas estándar. CI fija el tarball 5.4.9 con SHA-256.

## Pruebas de integración Aurora

`npm run test:lua-runtime` prueba semántica y bindings aislados. `npm test` carga HTML real con scripts inline Lua de ambos MIME, evento DOM y JavaScript desactivado. La demo externa está en `public/target/lua-polyglot.html`.

## Cobertura pendiente

Faltan corpus para GC real y tablas débiles, llamadas nativas bloqueantes, conformance completa de bibliotecas, async/defer, módulos, errores de parseo con mapas de fuente y mezcla de referencias entre runtimes. Reporta porcentajes junto a cada corpus; no uses “Lua 5.4 completo”.
