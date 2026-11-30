# Roadmap

## Etapa 1 — Infraestructura

- [x] Proyecto Vite modular y dos páginas independientes.
- [x] Carga por URL y archivo local.
- [x] Tokenizador HTML y árbol DOM propio.
- [x] Consola, inspector, viewport y captura del lienzo.

## Etapa 2 — Primer renderizado real

- [x] Parser CSS, selectores y cascada.
- [x] Box model, flujo normal e inline formatting.
- [x] Medición de texto con Canvas y ajuste de línea.
- [x] Paint Engine con fondos, bordes, radio, texto e imágenes.

## Etapa 3 — CSS moderno

- [x] Variables, herencia, especificidad y shorthands básicos.
- [x] Flexbox y Grid con distribución `fr`, gaps y alineación principal.
- [x] Posicionamiento static/relative/absolute/fixed/sticky.
- [x] Gradientes, sombras, opacidad y transforms 2D.
- [x] Media queries y diseño responsivo.
- [x] Pseudoelementos `::before`/`::after` y keyframes.
- [ ] Stacking contexts completos, `isolation`, `mix-blend-mode` y filters.
- [ ] Grid explícito con colocación densa, `minmax()` completo y subgrid.
- [ ] Flex wrapping y algoritmos de tamaño intrínseco completos.
- [ ] Floats, columnas, `clip-path`, máscaras y escritura vertical.

## Etapa 4 — JavaScript

- [x] QuickJS/WASM con límites de memoria, pila, CPU y temporizadores.
- [x] Bridge DOM, eventos, promesas, timers, RAF y `fetch` básico.
- [x] Clases, estilos, dataset Proxy y DOM dinámico.
- [x] Teclado, foco, formularios y scroll sobre el lienzo.
- [ ] Grafo de módulos ECMAScript e `import`.
- [ ] `MutationObserver`, `ResizeObserver`, `IntersectionObserver`.
- [ ] `FormData` completo, constraints nativas y `contenteditable`.

## Etapa 5 — Compatibilidad avanzada

- [x] Imágenes locales/remotas con CORS y fuentes locales mediante `FontFace`.
- [x] SVG básico: paths, rect, circle, ellipse, line, polyline, polygon, text y grupos.
- [x] Transiciones y keyframes para propiedades seleccionadas.
- [ ] SVG con gradientes, filters, clips, masks y `foreignObject`.
- [ ] Tablas con colspan/rowspan y border-collapse exacto.
- [ ] Recursos `<picture>`, `<source>`, vídeo/audio y carga priorizada.
- [ ] Invalidación granular y presupuesto de frame.

## Etapa 6 — Fidelidad y robustez

- [x] Suite unitaria y suite CDP sin Playwright.
- [x] Comparación visual desktop/mobile y métricas por regiones.
- [x] Pruebas de menú, pestañas, modal, formulario, timers, DOM y responsive.
- [x] Corpus inicial con `tests/fixtures/generic.html`, independiente del objetivo.
- [ ] Corpus ampliado con formularios, SVG y estilos dinámicos.
- [ ] Parser HTML con adopción de formato, foster parenting y plantillas completos.
- [ ] Mejoras guiadas por mapas de calor y deltas geométricos.
- [ ] Auditoría de accesibilidad del lienzo y alternativa semántica navegable.

## Siguiente hito

Reducir la diferencia del primer viewport desktop por debajo del 5 % de píxeles cambiados sin introducir atajos específicos de `target.html`, trabajando en apilamiento, tamaño intrínseco y precisión de pintura.
