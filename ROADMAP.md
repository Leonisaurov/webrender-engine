# ROADMAP — Etapas y objetivos

Estado al cierre de esta sesión: **etapas 1-6 con recorrido completo y verificación
automatizada** (41/41 unitarias, 13/13 interacciones, comparación visual con 0
errores de JS). El motor renderiza el documento objetivo completo y responde a
todas sus interacciones. Lo que sigue es profundización de fidelidad y alcance.

## Etapa 1 — Infraestructura ✅
- [x] Dos páginas independientes que comparten el documento
- [x] Superficie de renderizado (Canvas 2D con DPR)
- [x] Carga por URL / archivo / portapapeles
- [x] Arquitectura modular (14 módulos con fronteras claras)
- [x] HTML parser con máquina de estados + tree builder tolerante
- [x] DOM propio con las APIs esenciales

## Etapa 2 — Primer renderizado real ✅
- [x] CSS parser completo (reglas, at-rules, shorthands)
- [x] Cascada (origen/importancia/especificidad/orden) + herencia
- [x] Box model + flujo de bloques + colapso de márgenes
- [x] Texto medido y compuesto en líneas
- [x] Paint engine con orden de pintura

## Etapa 3 — CSS moderno ✅
- [x] Selectores avanzados (atributos, combinadores, nth-*, :not/:is)
- [x] Flexbox completo · [x] Grid (auto-fill, minmax, fr, spans)
- [x] Positioning static/relative/absolute/fixed/sticky
- [x] Media queries con re-evaluación en resize
- [x] Pseudoelementos ::before/::after
- [x] Variables CSS · [x] Transiciones · [x] @keyframes
- [x] Sombras, gradientes, overflow, fuentes @font-face

## Etapa 4 — JavaScript ✅
- [x] Runtime QuickJS WASM aislado con límites de recursos
- [x] Bindings DOM (document, elementos, classList, style, dataset, formularios)
- [x] Eventos con captura/bubbling y acciones por defecto
- [x] Manipulación dinámica con re-render (mutaciones → relayout)
- [x] Timers + requestAnimationFrame + promesas
- [x] Interacciones reales verificadas (13/13)

## Etapa 5 — Compatibilidad avanzada ✅ (núcleo)
- [x] SVG inline y externo (paths, arcos, gradientes, texto)
- [x] Imágenes con object-fit y tamaño natural
- [x] Fuentes externas compartidas con la referencia
- [x] Animaciones/transiciones activadas por CSS y JS
- [x] Gestión de errores aislada por origen (parser/CSS/layout/pintura/JS)
- [ ] Mejoras pendientes: ver "Siguiente horizonte"

## Etapa 6 — Pruebas de fidelidad ✅
- [x] Comparación automatizada contra Chromium (pixelmatch + MAE + regiones)
- [x] Pruebas unitarias y de interacción automatizadas en navegador real
- [x] Documento distinto al original soportado (carga por URL/archivo/portapapeles)
- [x] Problemas conocidos documentados

## Siguiente horizonte (prioridad sugerida)

### Fidelidad
1. **Botones inline-flex**: terminar el trazado del shrink-to-fit (STATUS.md,
   problema abierto 1) — es el defecto visual más visible.
2. **Métrica de líneas**: ajustar el modelo de half-leading/baseline al
   comportamiento exacto de Chromium para reducir el diff de texto.
3. **box-shadow inset** y **text-shadow múltiple**.
4. **Repeating gradients** y `conic-gradient`.
5. **Flotantes (float/clear)** con wrapping de líneas.
6. **Distribución de texto justificado** real.

### Alcance
7. **Módulos ES** con imports (variante asyncify de QuickJS o precarga).
8. **fetch()** con base URL del documento y CORS del anfitrión.
9. **Selectores :has()** (plan de invalidación por subárbol).
10. **Invalidación de estilos por subárbol** en vez de global (rendimiento).
11. **Custom properties heredadas reactivas** por nodo (registro estilo Houdini-lite).
12. **Tabla fija** (table-layout: fixed) y colapso de bordes real.

### Robustez
13. **Fuzzing del parser HTML/CSS** con documentos rotos.
14. **Perfiles de rendimiento** (tiempos por fase en la UI ya existen; añadir
    grafo de llama por módulo).
15. **Más documentos de prueba** (blog, dashboard de datos, landing minimalista)
    para impedir sobreajuste al documento original.
