# Portabilidad Lua y Android

La capa de bindings depende del contrato `LuaBindingContext`, de las interfaces declaradas y del DOM compartido. Ese contrato permite explorar otro backend sin cambiar el comportamiento web, pero hoy la implementación usa directamente el intérprete TypeScript Seis Tonos.

No se añadió ninguna dependencia de package manager para Lua ni se modificó la app Android. La rama de integración Android queda separada para el agente que ya trabaja allí. Este branch aporta solo el contrato web y el código TypeScript; no acredita una integración nativa.

## Requisitos pendientes para Android

1. Elegir y enlazar Lua 5.4 nativo sin incorporar QuickJS al path Lua.
2. Implementar userdata/handles estables sobre las APIs nativas del DOM de esa app.
3. Reutilizar las definiciones de API sin compartir memoria insegura entre el runtime C y TypeScript.
4. Construir un harness nativo que pruebe userdata, eventos, cancelación y liberación.
5. Confirmar con el responsable de la rama Android cómo consumir el contrato y los cambios.

La política indicada por el usuario es evitar dependencias nuevas en Android; este branch no altera su Gradle ni manifiestos.
