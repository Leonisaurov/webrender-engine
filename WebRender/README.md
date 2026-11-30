# WebRender

Motor de renderizado web propio, modular y verificable. WebRender analiza HTML, construye su DOM, interpreta CSS, calcula estilos y geometría, pinta en Canvas 2D y ejecuta el JavaScript del documento en QuickJS/WASM aislado.

No utiliza iframe, WebView, capturas ni un navegador embebido para renderizar el documento objetivo. Chromium solo interviene en las pruebas de referencia.

## Ejecución

Requisitos: Node.js 20+ y npm 10+.

```bash
npm install
npm run dev
```

- Renderizador: <http://127.0.0.1:5173/>
- Documento objetivo: <http://127.0.0.1:5173/target.html>

Para una compilación de producción:

```bash
npm run build
npm run preview
```

## Uso del renderizador

1. Escribe una URL o abre un archivo HTML local.
2. Pulsa **Cargar**. El documento se analiza con el parser del proyecto.
3. Haz clic sobre el lienzo para inspeccionar un nodo y sus estilos calculados.
4. Usa **Tab**, **Shift+Tab**, Enter, Espacio y Escape para operar controles.
5. La rueda desplaza el documento y dispara eventos `scroll`.
6. Cambia el viewport con los presets o los campos de ancho/alto.
7. La consola muestra `console.*`, errores de QuickJS y recursos fallidos.
8. **Capturar lienzo** descarga el resultado actual del Paint Engine.

El parámetro `?bare=1` oculta el chrome del renderizador para pruebas:

```text
/?bare=1&target=/target.html&width=1440&height=900
```

## Pruebas

```bash
npm test             # parser, DOM, selectores, cascada, layout y QuickJS
npm run test:e2e     # interacciones reales y capturas mediante CDP
npm run compare      # recalcula métricas sobre las capturas existentes
npm run docs:check   # valida la documentación de continuidad
npm run build        # compilación Vite
```

`test:e2e` inicia Vite, crea objetivos Chromium con CDP, prueba menú, pestañas, temporizadores, DOM dinámico, diálogo, formulario, teclado, scroll y responsive, y guarda resultados en `tests/artifacts/`.

Si el ejecutable no se detecta automáticamente:

```bash
CHROMIUM_PATH=/ruta/a/chromium npm run test:e2e
```

En equipos con poca RAM libre, ejecuta la suite con un scope limitado y un solo navegador secuencial:

```bash
systemd-run --user --scope --quiet -p MemoryMax=2G -p CPUQuota=200% npm run test:e2e
```

## Estado

El proyecto es funcional, pero **no es una emulación completa de un navegador moderno**. La matriz honesta está en [COMPATIBILITY.md](COMPATIBILITY.md), el trabajo actual en [STATUS.md](STATUS.md) y la arquitectura en [ARCHITECTURE.md](ARCHITECTURE.md).

## Documentación

- [ARCHITECTURE.md](ARCHITECTURE.md): módulos y flujo de datos.
- [ROADMAP.md](ROADMAP.md): etapas y siguientes frentes.
- [STATUS.md](STATUS.md): estado real y continuidad.
- [COMPATIBILITY.md](COMPATIBILITY.md): implementado, parcial y pendiente.
- [TESTING.md](TESTING.md): procedimiento, resultados y límites.
- [DECISIONS.md](DECISIONS.md): decisiones técnicas y alternativas descartadas.
