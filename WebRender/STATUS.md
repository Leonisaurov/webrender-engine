# Estado real

Última actualización: 28 de noviembre de 2026.

## Qué funciona

- El renderizador carga `target.html` sin iframe y construye un DOM propio.
- El parser HTML maneja anidamiento, atributos, comentarios, entidades, elementos vacíos, raw text y cierres implícitos básicos.
- El motor CSS resuelve selectores combinados, pseudoclases estructurales, especificidad, orden, `!important`, herencia y variables.
- El layout calcula flujo normal, texto, Flexbox, Grid, tablas básicas y posicionamiento.
- El Paint Engine dibuja el resultado en Canvas 2D, incluidos gradientes, sombras, bordes, radios, imágenes, SVG básico y transforms 2D.
- QuickJS ejecuta el JavaScript externo del objetivo y modifica el DOM propio.
- Menú, pestañas, temporizadores, módulos dinámicos, diálogo, formulario, teclado y scroll han pasado la suite CDP.
- El viewport responsive recalcula media queries y geometría.
- La consola y el inspector muestran errores, árbol DOM y estilos calculados.

## Pruebas ejecutadas

- `npm test`: **29/29** pruebas unitarias superadas.
- `npm run test:e2e`: interacciones y capturas desktop/mobile superadas mediante CDP, con umbrales automáticos.
- `npm run build`: compilación Vite superada; genera `dist/index.html` y `dist/target.html`.
- Producción CDP: documento objetivo correcto, sin errores HTTP ni de JavaScript.
- Última comparación:
  - Desktop 1440×900: **5,82 %** de píxeles cambiados; MAE **12,53**.
  - Mobile 390×844: **9,31 %** de píxeles cambiados; MAE **16,23**.
  - `h1`, `.hero-grid`, `.hero-visual` y `.feature-grid` coinciden en posición/dimensiones con tolerancia máxima de **0,12 px** en la medición desktop.
- Los artefactos están en `tests/artifacts/` y `metrics.json`.
- Revisión crítica adversarial: 11 rondas; la última no contiene hallazgos CONFIRMADOS ni reparaciones pendientes.

## Problemas conocidos

- La fidelidad global no es la de un navegador moderno: la diferencia visual sigue siendo material.
- El parser HTML no implementa todavía adopción de formato, foster parenting ni plantillas completos.
- Flexbox carece del algoritmo intrínseco y wrapping completos.
- Grid no cubre colocación densa, subgrid ni todos los tamaños automáticos.
- El apilamiento y los stacking contexts son simplificados.
- No hay filters, `backdrop-filter`, `mix-blend-mode`, máscaras ni transforms 3D.
- SVG es básico y no resolverá gradientes/filters internos.
- JavaScript no resuelve aún grafos de módulos ni observadores.
- La invalidación reconstruye estilos y layout completos.
- El lienzo no expone todavía un espejo semántico completo para tecnologías de asistencia.

## En desarrollo

Revisión crítica y ampliación del corpus; siguientes frentes: gradientes, apilamiento y precisión de SVG.

## Siguiente paso concreto

Atacar la región superior derecha del primer viewport (40,39 % de píxeles cambiados en desktop) trabajando en gradientes, apilamiento y precisión de SVG. Ampliar `tests/fixtures/` con formularios, SVG y estilos dinámicos, manteniendo los umbrales actuales como regresión.
