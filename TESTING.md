# TESTING — Procedimiento de pruebas y resultados

## Cómo se prueba el motor

El motor necesita un entorno con canvas (medición de texto) y WebAssembly
(QuickJS), por lo que todas las pruebas se ejecutan en **Chromium real** contra
el servidor de desarrollo en el puerto 3000. El cliente es propio
(`tests/cdp.mjs`): lanza Chromium headless y habla el protocolo DevTools por
WebSocket, sin Playwright. Se usa `/usr/bin/chromium-headless-shell` por
defecto (o la ruta de `CHROMIUM_PATH`). La página del renderizador expone
`window.__ENGINE__` (y helpers de parseo/eventos) para que los scripts de
prueba manipulen y observen el motor.

Para fijar el viewport del documento en las pruebas se pasa `?vw=1440&vh=900`
en la URL del renderizador (o se llama a `window.__auroraSetViewport(w, h)`).

```bash
node tests/unit-tests.mjs        # aserciones unitarias por módulo
node tests/interactions.mjs      # flujos de usuario end-to-end sobre el canvas
node tests/visual-compare.mjs    # comparación visual automatizada (diff/MAE/regiones)
node tests/features.mjs          # paridad de las funciones portadas del motor anterior
node tests/network-backend.mjs   # solicitudes inyectadas, metadatos y cancelación
node tests/scheduler-backend.mjs # reloj, frames, timers y liberación al destruir el motor
node tests/geometry-audit.mjs    # auditoría geométrica elemento a elemento vs Chromium
node tests/animation-live.mjs    # ciclo de vida de animaciones + FPS en vivo
node tests/check-fresh.mjs       # verificación de que el bundle servido es el último
```

### Auditoría geométrica (nueva)
`tests/geometry-audit.mjs` compara rectángulos (x/y/w/h) de ~40 selectores clave
entre la referencia Chromium y el motor, umbral 4 px, y escribe
`tests/geometry-report.json`. Es la herramienta principal para localizar
desbordes/tamaños erróneos sin depender de capturas. Última ejecución: 94
diferencias (todas < 12 px salvo drift acumulado por métricas de texto);
antes de la ronda: 153 con desbordes > 400 px.

### Ciclo de vida de animaciones (nuevo)
`tests/animation-live.mjs` muestrea cada ~350 ms: opacidad de los elementos
con fadeUp (debe llegar a 1 y QUEDARSE en 1 — el bug del reinicio en bucle),
transform del pulse-dot (debe seguir cambiando — animación infinite), FPS del
motor y flags del AnimationEngine. Verificación: `fadeUp termina y se queda:
SÍ`, `pulse-dot anima en bucle: SÍ`, FPS 40-41.

## 1. Pruebas unitarias — resultado: 41/41 ✅

Cobertura por módulo (todas ejecutadas dentro del navegador):

| Módulo | Casos |
| --- | --- |
| HTML parser | estructura, elementos vacíos, entidades (texto y atributos), comentarios, recuperación de malformados, rawtext script/style |
| DOM | querySelector(All), classList (add/toggle con force/contains), árbol (append/insert/remove), innerHTML get/set, closest/matches, dataset, createTextNode |
| CSS | selectores compuestos, especificidad, variables CSS, calc()+clamp(), herencia tipográfica, media queries responsivas (resize real), pseudoelementos, box-sizing |
| Layout | altura del documento, header sticky de 64 px, grid de 3 columnas con anchos iguales, flex del hero, tablas con filas, imágenes con tamaño natural, centrado con margin auto, overflow hidden |
| Texto | salto de línea multi-línea, text-transform uppercase |
| Eventos | bubbling + stopPropagation + preventDefault, hover |
| JS runtime | script de la página sin errores, listeners de scroll/resize registrados, timers+rAF+textContent, contador animado |
| SVG | brand-mark inline, SVG externo de <img> parseado |
| Recursos | fuentes Inter/Space Grotesk cargadas, hoja externa con >100 reglas |

`tests/unit-results.json` guarda el detalle.

## 2. Interacciones end-to-end — resultado: 13/13 ✅

Cada flujo se ejecuta sobre el canvas (clics sintéticos convertidos a
coordenadas de documento por el propio controlador de entrada del motor) y se
comprueba el estado del DOM del motor:

1. Dropdown: clic abre, clic fuera cierra ✅
2. Tema claro/oscuro (clase + variables CSS) ✅
3. Pestañas (panel activo cambia) ✅
4. Acordeón FAQ ✅
5. Modal: abrir con botón ✅ y cerrar con Esc ✅
6. Formulario: validación con mensajes dinámicos ✅ y envío válido con éxito ✅
7. Precios mensual/anual (textContent actualizado) ✅
8. Teclado "/" enfoca la búsqueda ✅
9. Scroll: barra de progreso al 88 % ✅
10. Navegación por anclas (scroll a #pricing) ✅

`tests/interaction-results.json` guarda el detalle.

## 3. Comparación visual — resultado: desktop 9.94 % / móvil 13.33 % ✅

Última ejecución (después de la ronda de fidelidad):

| Viewport | diff píxeles | MAE | Errores JS del documento |
| --- | --- | --- | --- |
| desktop-1440 | **9.94 %** (antes 29.7 %) | 17.6 (antes 23.3) | 0 |
| móvil-375 | **13.33 %** (antes 20.8 %) | 24.6 | 0 |

El diff restante está dominado por antialiasing de texto y offsets de línea
(±1-2 px) por métricas de canvas vs layout nativo — fidelidad, no funcionalidad.

## 4. Ciclo de vida de animaciones — ✅

- fadeUp (entrada, fill both): reproduce UNA vez y permanece en opacity 1
  (el bug del reinicio en bucle está corregido y verificado con
  `animation-live.mjs`).
- blobFloat / pulse (infinite): siguen en bucle correctamente.
- FPS con animaciones infinitas activas: 40-41 (cachés de blur/sombras +
  tick sin recascada por frame).

## 5. Interacciones — resultado: 13/13 ✅

Dropdown abre/cierra, tema claro/oscuro, pestañas, acordeón FAQ, modal
abrir + cerrar con Esc (reales, no vacuos), formulario con validación y
éxito, precios anual 49→39, tecla "/" foco búsqueda, barra de progreso,
navegación por anclas.

## 6. Flujo de trabajo recomendado

1. `node tests/unit-tests.mjs` — sin regresiones (41/41).
2. `node tests/geometry-audit.mjs` — detectar desbordes/tamaños erróneos.
3. `node tests/animation-live.mjs` — animaciones y FPS.
4. `node tests/interactions.mjs` — 13/13.
5. `node tests/visual-compare.mjs` — el % no debe subir respecto al último
   informe (`tests/comparisons/report.json`).

> IMPORTANTE: el servidor de desarrollo (Turbopack) a veces no detecta los
> cambios en `src/engine/**` — si los resultados no reflejan una edición,
> reiniciar el servidor y verificar con `node tests/check-fresh.mjs`.
