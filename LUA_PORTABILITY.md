# Portabilidad Lua y Android

La plataforma web ejecuta Lua 5.4.9 oficial compilado a WebAssembly. El adaptador C de Aurora presenta userdata y trampolines de llamadas host; `AURORA_WEB_IDL` y `WEB_API_IMPLEMENTATIONS` describen las operaciones compartidas. El intérprete TypeScript de Seis Tonos permanece como referencia del corpus diferencial, no como backend de páginas.

No se añadió ninguna dependencia de package manager para Lua ni se modificó la app Android. La rama de integración Android queda separada para el agente que ya trabaja allí. Este branch verifica solo el backend web/Wasm; no acredita una integración nativa ni una ABI C/TypeScript compartida con JNI.

## Requisitos pendientes para Android

1. Elegir y enlazar Lua 5.4 nativo sin incorporar QuickJS al path Lua ni añadir dependencias a Android.
2. Implementar userdata/handles estables sobre las APIs nativas del DOM de esa app.
3. Definir una ABI portable para reutilizar las definiciones de API sin compartir memoria insegura entre el runtime C y TypeScript.
4. Integrar el contrato al host nativo real de la app y extender el harness de prueba para cubrir sus bindings y eventos. El harness de esta rama usa un DOM simulado y solo valida Lua + un ABI C mínimo.
5. Integrar mediante el agente de Android cuando su rama y harness estén listos; este branch no los modifica.

La política indicada por el usuario es evitar dependencias nuevas en Android; este branch no altera su Gradle ni manifiestos.

## Harness nativo de Lua sin QuickJS

`scripts/build-lua-native-harness.sh` compila la VM oficial Lua 5.4.9 con un compilador C del sistema y ejecuta `scripts/lua-native-harness.c`. La compilación usa el directorio indicado por `LUA_SRC`; si no existe, descarga el tarball oficial y verifica su SHA-256 antes de compilar. El harness no enlaza QuickJS, Emscripten, Chromium ni paquetes npm.

Para ejecutarlo desde la raíz del repositorio:

```sh
LUA_SRC=/ruta/a/lua-5.4.9/src scripts/build-lua-native-harness.sh
```

El host mínimo de prueba modela un `document:getElementById()` que devuelve userdata con handles opacos, una propiedad `textContent`, identidad de handle y un listener `click` retenido con referencias del registro Lua. La prueba también verifica cancelación/liberación del listener, corrutinas, valores y metatablas Lua, una cuota compartida de instrucciones/trabajo heredada por corrutinas y consumida por el matcher de `string.find`/`match`/`gsub` y las búsquedas literales, rechazo no absorbible por `pcall`, un asignador con límite por estado y que `lua_close` libera sus asignaciones.

Este harness demuestra que la VM Lua y un adaptador C pequeño pueden comunicarse sin QuickJS. Su DOM es un host de prueba local: no prueba integración con el DOM de la app Android, JNI, una ABI entre C y TypeScript, ni sustitución del runtime JavaScript en Android. El agente de Android debe integrar su host nativo en su rama sin añadir dependencias a la app.
