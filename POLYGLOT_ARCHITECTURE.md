# Arquitectura Polyglot de Aurora

## Estado

La rama ejecuta Lua 5.4.9 oficial como VM C compilada a WebAssembly y conserva QuickJS para JavaScript. La integración incluye scripts clásicos inline, externos, dinámicos, `async`/`defer`, un `fetch` mínimo con `task.await`, `Storage` compartido y módulos Lua estáticos declarados con resolución relativa y caché. Sigue siendo parcial: el subset CSP cubre scripts, estilos, imágenes, fuentes y conexiones desde cabeceras simples y metas, pero no aplica todas las directivas ni la gramática completa; faltan Same-Origin completa, muchas APIs web, interoperabilidad Lua↔JS general, scheduler formal y migración completa de Seis Tonos. Android/JNI se desarrolla en otra rama y no forma parte de esta implementación web. El estado medido se mantiene en [POLYGLOT_STATUS.md](POLYGLOT_STATUS.md).

## Límites por lenguaje

```text
HTML/CSS ──> HTMLParser ──> Document/DOM ──> estilos/layout/pintura
                              │
                 ┌────────────┴─────────────┐
                 │                          │
       ScriptRuntime (QuickJS)     LuaScriptRuntime (PUC Lua 5.4.9 / Wasm)
       JS fuente                   Lua fuente, VM Lua oficial
       bindings JS                 userdata + metatablas oficiales
                 │                          │
                 └── eventos/timers/DOM Aurora ──┘
```

La página Lua y la página JavaScript operan sobre el mismo `Document`, nodos, CSSOM simplificado, eventos y áreas Storage por origen. Cada lenguaje conserva su representación interna. Lua corre en el C VM oficial y sus bindings usan userdata; no se traduce a JavaScript ni llama a QuickJS.

`AURORA_WEB_IDL` en `src/engine/scripting/web-idl.ts` es un contrato declarativo inspirado en Web IDL, limitado a las interfaces implementadas aquí. `src/engine/lua/bindings.ts` resuelve herencia y despacha a implementaciones del DOM real. Las operaciones marcadas `luaOnly` documentan extensiones de fachada para Lua sin alterar la superficie QuickJS; por ejemplo, `Element.dataset` mantiene el Proxy dinámico en JavaScript y devuelve a Lua una fachada `DOMStringMap` con métodos explícitos. QuickJS genera desde el descriptor los miembros estáticos de `DOMTokenList` y `CSSStyleDeclaration`, y deriva los nombres de `Element.classList`/`Element.style`; conserva adaptadores semánticos explícitos y propiedades CSS camelCase manuales. El resto de wrappers JavaScript aún es manual. El descriptor no se presenta como corpus WHATWG ni como generador general.

## Ciclo de vida

- `Engine.pageScripting` controla Lua y JavaScript por separado.
- QuickJS se prepara para documentos con JavaScript habilitado aunque no tengan etiquetas `<script>`, para conservar las APIs de diagnóstico y el ciclo de eventos existentes. Un documento Lua-only puede omitir QuickJS desactivando JavaScript en `pageScripting`.
- El módulo Emscripten y el estado Lua se crean al ejecutar el primer script Lua habilitado; cada runtime de documento recibe su propia instancia Wasm.
- Al cargar un documento nuevo se liberan ambos contextos y sus callbacks registrados.
- El motor comparte timers y `requestAnimationFrame`; `task.spawn` y `task.wait` reanudan corrutinas Lua mediante `lua_resume`, sin Asyncify. `task.await` solo espera el token de `fetch` propio de Aurora dentro de una tarea Lua; Promises JS arbitrarias todavía no se convierten en valores Lua.

## Ampliar con otro lenguaje

1. Añadir el tipo de script sin cambiar el DOM.
2. Definir contrato y conversiones explícitas en `src/engine/scripting/`.
3. Crear un adaptador de runtime, aislado por documento.
4. Reutilizar `Document`, eventos y scheduler del motor.
5. Añadir pruebas que demuestren ausencia de traducción a otro lenguaje.

## Límites actuales

Dieciséis interfaces están descritas en el contrato, y su cobertura no representa todas las APIs de Aurora. No existe un broker completo de capacidades por origen ni un puente general entre valores Lua/JS. Las fuentes de red están restringidas al origen virtual y los redirects se rechazan; el subset CSP de cabecera/meta filtra scripts, estilos, imágenes, fuentes y conexiones, pero no todas las clases de recursos ni toda la gramática. No declarar el runtime seguro para páginas hostiles. El backend Android nativo corresponde a su rama separada. El Wasm generado y su build reproducible se documentan en [LUA_WASM_BUILD.md](LUA_WASM_BUILD.md); la decisión está en [ADR-0001](docs/adr/0001-lua-runtime.md). Ver [SCRIPT_RUNTIME_SPEC.md](SCRIPT_RUNTIME_SPEC.md), [WEB_API_BINDINGS.md](WEB_API_BINDINGS.md), [POLYGLOT_STATUS.md](POLYGLOT_STATUS.md) y [LUA_SECURITY.md](LUA_SECURITY.md).
