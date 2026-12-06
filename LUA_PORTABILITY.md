# Portabilidad Lua y Android

La plataforma web ejecuta Lua 5.4.9 oficial compilado a WebAssembly. El adaptador C de Aurora presenta userdata y trampolines de llamadas host; `AURORA_WEB_IDL` y `WEB_API_IMPLEMENTATIONS` describen las operaciones compartidas. El intérprete TypeScript de Seis Tonos permanece como referencia del corpus diferencial, no como backend de páginas.

No se añadió ninguna dependencia de package manager para Lua ni se modificó la app Android. La rama de integración Android queda separada para el agente que ya trabaja allí. Este branch verifica solo el backend web/Wasm; no acredita una integración nativa ni una ABI C/TypeScript compartida con JNI.

## Requisitos pendientes para Android

1. Elegir y enlazar Lua 5.4 nativo sin incorporar QuickJS al path Lua ni añadir dependencias a Android.
2. Implementar userdata/handles estables sobre las APIs nativas del DOM de esa app.
3. Definir una ABI portable para reutilizar las definiciones de API sin compartir memoria insegura entre el runtime C y TypeScript.
4. Construir un harness nativo que pruebe userdata, eventos, cancelación y liberación.
5. Integrar mediante el agente de Android cuando su rama y harness estén listos; este branch no los modifica.

La política indicada por el usuario es evitar dependencias nuevas en Android; este branch no altera su Gradle ni manifiestos.
