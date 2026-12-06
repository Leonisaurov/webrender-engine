# Estado de Aurora Polyglot

## Entregado en `feat/lua-runtime`

- Contrato declarativo Web-IDL-inspired para nueve interfaces y bindings Lua sobre el DOM Aurora.
- Ejecución de fuente Lua sin traducción a JavaScript ni llamada a QuickJS.
- Userdata opaco, identidad por objeto, tablas/metatablas/corrutinas Lua del intérprete vendorizado.
- Scripts inline Lua de dos MIME, carga externa secuencial, eventos, timers y `task.wait`.
- Interruptores independientes de scripting JS/Lua y destrucción de contextos.
- Demo externa, corpus diferencial reproducible, pruebas de runtime/HTML y workflow CI.
- Sin dependencias npm/Android nuevas.

## Resultado de validación observado

- `npm run typecheck`: pasa.
- `npm run build`: pasa.
- `npm run test:lua-runtime`: 12 assertions.
- Corpus con binario Lua oficial 5.4.9: 215/228 pasan, 13 casos translator-only omitidos por upstream.
- `npm test`: 155/155 pasan, incluidos scripts Lua inline/externos, JavaScript desactivado, eventos compartidos, corrutina y liberación de QuickJS al navegar.
- `npm run test:features`: 186/186 pasan.
- `npm run test:interactions`: 13/13 flujos existentes pasan.

## Bloqueos de aceptación todavía abiertos

Esta rama **no está completa según los criterios finales** del plan.

1. El intérprete de Seis Tonos es un intérprete AST TypeScript, no la VM oficial Lua 5.4 ni Lua WASM/native.
2. No existe un límite de heap fiable ni una auditoría de seguridad para scripts hostiles; CSP/origen/CORS no están aplicados al loader.
3. `async`, `defer`, scripts dinámicos, módulos ES y módulos Lua no están implementados.
4. El scheduler Lua cubre timers y `task.wait`, no `fetch`/promises/`task.await`, starvation formal ni orden multilenguaje especificado.
5. Los bindings cubren un subconjunto pequeño; faltan APIs verificadas completas, generación de bindings JS/Lua y matriz exhaustiva API por API.
6. No hay puente explícito de interoperabilidad de valores JavaScript↔Lua.
7. Seis Tonos solo sirve de referencia de runtime y corpus; no se integró su app interactiva completa.
8. No hay backend nativo Android ni harness nativo. La app Android pertenece a otra rama/agente y este branch no modifica sus dependencias.
9. Faltan benchmarks de rendimiento y pruebas adversariales específicas.
10. CI se añadió, pero aún necesita ejecutarse en GitHub y crear evidencia de workflow verde.
11. La rama aún debe publicarse y necesita PR con el estado y evidencia real; no se debe fusionar automáticamente.

Consulta [LUA_SECURITY.md](LUA_SECURITY.md), [LUA_COMPATIBILITY.md](LUA_COMPATIBILITY.md) y [LUA_PORTABILITY.md](LUA_PORTABILITY.md) para las restricciones.
