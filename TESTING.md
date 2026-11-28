# TESTING — Procedimiento de pruebas y resultados

## Cómo se prueba el motor

El motor necesita un entorno con canvas (medición de texto) y WebAssembly
(QuickJS), por lo que todas las pruebas se ejecutan en **Chromium real**
(Playwright, navegador en `~/.cache/ms-playwright`) contra el servidor de
desarrollo en el puerto 3000. La página del renderizador expone
`window.__ENGINE__` (y helpers de parseo/eventos) para que los scripts de
prueba manipulen y observen el motor.

```bash
node tests/unit-tests.mjs       # aserciones unitarias por módulo
node tests/interactions.mjs     # flujos de usuario end-to-end sobre el canvas
node tests/visual-compare.mjs   # comparación visual automatizada
```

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

## 3. Comparación visual automatizada

Procedimiento (tal como se pidió: mismo documento, dos motores, diff por
píxeles):

1. Abrir `/target/index.html?static=1` en Chromium de referencia (el modo
   `static` congelar animaciones/temporizadores mediante la colaboración de la
   propia página) y capturar la región del documento.
2. Abrir el renderizador, esperar `ready`, congelar animaciones por el mismo
   camino del documento y capturar el canvas del motor (`toDataURL`).
3. Normalizar tamaños y comparar con `pixelmatch` (threshold 0.12).
4. Calcular métricas: píxeles diferentes y %, error absoluto medio por canal,
   y mapa de diferencias por regiones (6×4) con las peores regiones.
5. Guardar `reference-*.png`, `engine-*.png`, `diff-*.png` y `report.json`.

### Resultados actuales

| Viewport | Píxeles diferentes | Error absoluto medio | Errores JS del motor |
| --- | --- | --- | --- |
| Desktop 1440×900 | 29.66 % | 23.26 | 0 |
| Móvil 375×812 | 20.81 % | 26.45 | 0 |

Interpretación honesta del diff restante:

- **Antialiasing y métrica de texto**: el motor dibuja texto con `fillText`
  sobre canvas y compone líneas con sus propias métricas; Chromium usa el
  pipeline tipográfico del sistema. Las líneas quedan en posiciones que
  difieren 1-3 px, y el gamma del texto difiere → la mayor parte del diff.
- **Elementos que el motor aún no procesa** (blurs de decoración fuera de
  fondos, sombras inset, micro-espaciados) suman la minoría restante.
- La **estructura** (posiciones de secciones, tamaños de tarjetas, grid, tabla,
  footer) coincide; el diff se concentra en bordes de texto y degradados.

Las capturas y el mapa de calor están en `tests/comparisons/`.

## 4. Protocolo de regresión

Antes de dar por terminada cualquier corrección:

1. `node tests/unit-tests.mjs` — sin regresiones (41/41).
2. `node tests/interactions.mjs` — 13/13.
3. `node tests/visual-compare.mjs` — el % no debe subir respecto al último
   informe guardado.
4. `bun run lint` — sin errores.

## Problemas conocidos abiertos

- **Botones inline-flex**: el texto puede envolverse a dos líneas ("Empezar
  gratis") porque el doble paseo de medición (intrínseco → shrink-to-fit →
  flex) pierde el ancho de pads en una rama. Ver STATUS.md para el plan.
- La métrica de líneas del motor difiere ~1-3 px de Chromium en algunos bloques
  (fuente del diff visual, no un fallo funcional).
- El clic sintético sobre elementos pequeños tras un salto de scroll puede
  requerir el reintento del arnés (el mecanismo directo está verificado).
