# Estado de Aurora Polyglot

## Entregado en `feat/lua-runtime`

- Contrato declarativo Web-IDL-inspired para nueve interfaces y bindings Lua sobre el DOM Aurora.
- VM C oficial Lua 5.4.9 compilada a WebAssembly; fuente Lua ejecutada sin traducir a JavaScript ni llamar a QuickJS.
- Userdata C opaco con identidad estable, metatablas oficiales y trampolines host que despachan a las implementaciones compartidas.
- Scripts inline Lua de dos MIME, carga externa secuencial, eventos, timers, corrutinas oficiales, `task.spawn` y `task.wait`.
- Allocator de 12 MiB por estado, hook de instrucciones de 250.000 por ejecución/reanudación y módulo Wasm con máximo 128 MiB por documento.
- Guardas para la cola de callbacks reentrantes, referencias de callbacks y liberación segura de userdata.
- Build fijado a Lua oficial 5.4.9 por SHA-256, smoke tests C/Wasm y CI que regenera el runtime.
- Interruptores independientes de scripting JS/Lua y destrucción de contextos.
- Demo externa, corpus diferencial reproducible, pruebas de runtime/HTML y workflow CI.
- Prueba HTML que ejecuta JavaScript y Lua secuencialmente sobre el mismo DOM y confirma que existen runtimes separados.
- Sin dependencias npm/Android nuevas.

## Resultado de validación observado

- `npm run typecheck`: pasa.
- `npm run build`: pasa.
- `npm run test:lua-runtime`: pasa contra el runtime oficial Wasm; cubre userdata/DOM, identidad, callbacks, corrutinas, `<const>`, allocator y hook.
- `scripts/build-lua-wasm.sh`: compila el smoke harness y el adaptador de producción; el smoke de C/Wasm pasa para Lua 5.4.9.
- `npm run test:lua-wasm-differential`: 222/222 casos del corpus pasan contra Lua oficial 5.4.9 en la VM integrada; 6 se omiten explícitamente por bibliotecas retiradas o cuota de seguridad (`os`, `load`, `collectgarbage` y el bucle de 3 millones).
- Corpus Seis Tonos vs CLI oficial Lua 5.4.9: 224/228 pasan; 9 casos antes omitidos se reactivaron; 4 permanecen omitidos por dos discrepancias estáticas y dos límites de recursión del intérprete auxiliar.
- `npm test`: 156/156 pasan, incluidos scripts Lua inline/externos, JavaScript desactivado, coexistencia JS+Lua, eventos compartidos, corrutina y liberación de QuickJS al navegar.
- `npm run test:features`: 186/186 pasan.
- `npm run test:interactions`: 13/13 flujos existentes pasan.

## Bloqueos de aceptación todavía abiertos

Esta rama **no está completa según los criterios finales** del plan.

1. No se ha implementado ni verificado el backend Lua nativo Android/ JNI. La app Android pertenece a otra rama/agente y esta rama no modifica sus dependencias.
2. El allocator y el hook limitan recursos por estado, pero no hay auditoría completa para scripts hostiles; CSP/origen/CORS no se aplican al loader y llamadas C/host bloqueantes no se interrumpen.
3. `async`, `defer`, scripts dinámicos, módulos ES y módulos Lua/`require` no están implementados.
4. El scheduler soporta timers, `task.spawn` y `task.wait`; no soporta `fetch`/promises/`task.await`, orden multilenguaje formal ni pruebas de starvation completas.
5. Los bindings cubren nueve interfaces; faltan APIs verificadas completas, generación automática de bindings y matriz exhaustiva API por API.
6. No hay puente explícito de interoperabilidad de valores JavaScript↔Lua.
7. Seis Tonos sirve de referencia y corpus. La VM Wasm corre el corpus diferencial; no se integró la app interactiva completa de Seis Tonos y falta ampliar la evidencia de bindings/GC.
8. Faltan benchmarks y pruebas adversariales de aislamiento, GC/finalizadores, handles stale y origen.
9. La CI ahora regenera Lua/Wasm con Emscripten 7.0.3; falta el nuevo resultado remoto para esta versión de la rama.
10. La rama está publicada y la PR de borrador #2 se mantiene abierta; no se debe fusionar automáticamente.

Consulta [LUA_SECURITY.md](LUA_SECURITY.md), [LUA_COMPATIBILITY.md](LUA_COMPATIBILITY.md) y [LUA_PORTABILITY.md](LUA_PORTABILITY.md) para las restricciones.
