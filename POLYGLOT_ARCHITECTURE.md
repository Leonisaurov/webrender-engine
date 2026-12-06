# Arquitectura Polyglot de Aurora

## Estado

Esta rama entrega una primera integración vertical de Lua y JavaScript. No es la arquitectura definitiva de la misión: el runtime Lua procede de un intérprete AST TypeScript y faltan módulos, scheduler completo y aislamiento de memoria verificable. El estado medido se mantiene en [POLYGLOT_STATUS.md](POLYGLOT_STATUS.md).

## Límites por lenguaje

```text
HTML/CSS ──> HTMLParser ──> Document/DOM ──> estilos/layout/pintura
                              │
                 ┌────────────┴─────────────┐
                 │                          │
       ScriptRuntime (QuickJS)     LuaScriptRuntime (Seis Tonos)
       JS fuente                   Lua fuente, AST directo
       bindings JS                 userdata + metatablas Lua
                 │                          │
                 └── eventos/timers/DOM Aurora ──┘
```

La página Lua y la página JavaScript operan sobre el mismo `Document`, nodos, CSSOM simplificado y sistema de eventos. Cada lenguaje conserva su representación interna. La integración Lua no llama a QuickJS ni genera JavaScript.

`AURORA_WEB_IDL` en `src/engine/scripting/web-idl.ts` es un contrato declarativo inspirado en Web IDL, limitado a las interfaces implementadas aquí. `src/engine/lua/bindings.ts` resuelve herencia y despacha a implementaciones del DOM real. No se presenta como corpus WHATWG ni genera por ahora los bindings JavaScript.

## Ciclo de vida

- `Engine.pageScripting` controla Lua y JavaScript por separado.
- QuickJS se prepara para documentos con JavaScript habilitado aunque no tengan etiquetas `<script>`, para conservar las APIs de diagnóstico y el ciclo de eventos existentes. Un documento Lua-only puede omitir QuickJS desactivando JavaScript en `pageScripting`.
- El contexto Lua se crea al ejecutar el primer script Lua habilitado.
- Al cargar un documento nuevo se liberan ambos contextos y sus callbacks registrados.
- El motor comparte timers y `requestAnimationFrame`; el scheduler Lua usa corrutinas y `task.wait` como extensión cooperativa.

## Ampliar con otro lenguaje

1. Añadir el tipo de script sin cambiar el DOM.
2. Definir contrato y conversiones explícitas en `src/engine/scripting/`.
3. Crear un adaptador de runtime, aislado por documento.
4. Reutilizar `Document`, eventos y scheduler del motor.
5. Añadir pruebas que demuestren ausencia de traducción a otro lenguaje.

## Límites actuales

Solo un subconjunto de interfaces del DOM está descrito. No existe una tabla completa de capacidades por origen, puente general entre valores Lua/JS, compilación oficial Lua a WebAssembly ni backend nativo Android. Ver [SCRIPT_RUNTIME_SPEC.md](SCRIPT_RUNTIME_SPEC.md), [WEB_API_BINDINGS.md](WEB_API_BINDINGS.md) y [LUA_SECURITY.md](LUA_SECURITY.md).
