# Traspaso: cobertura CSS

## Continuación (2026-12-14)

Se añadió soporte de colocación Grid en los ejes lógicos para `vertical-rl` y
`vertical-lr`: pistas explícitas, spans, auto-placement, gaps, RTL, distribución
de tracks, pistas `fr`/porcentuales y gaps porcentuales con dimensiones
definidas, stretch por defecto en ambos ejes y stretch de un eje para items con
escritura horizontal, `height:auto` desde tracks de columna y alineación
`safe`/`unsafe`. La comparación `test:css-grid-vertical-writing` compara trece
layouts y las cajas de los contenedores con Chromium; incluye
`self-start`/`self-end` según la escritura del item y fallback seguro ante
overflow. También pasaron las regresiones Grid RTL, complejo, intrinsic
spans/rows y nested subgrid.
`typecheck` y build pasaron.

También se añadió `test:css-clearance-margins`: nueve comparaciones de los
bordes de floats y cajas despejadas con Chromium, con márgenes positivos y
negativos, valores `clear` lógicos en LTR/RTL, ambos lados y descendientes. Pasó;
el soporte de clearance vertical y sus interacciones con fragmentación siguen
parciales.

Esto no completa Grid vertical. Sus contribuciones intrínsecas, porcentajes con
ejes indefinidos, stretch de items de escritura vertical, baseline y propagación
de subgrid todavía necesitan adaptar tamaños físicos a los ejes lógicos. Seguir
desde `COMPATIBILITY.md`; conservar el
criterio de no marcar CSS completo mientras queden apartados parciales. No se
ejecutó la suite total en esta continuación.

Fecha: 2026-12-07. Repositorio: `Leonisaurov/webrender-engine`.

## Estado

La cobertura CSS **no está completa**. `COMPATIBILITY.md` es el inventario de referencia y conserva las marcas parciales y pendientes. `ROADMAP.md` registra las mejoras recientes. El siguiente chat debe continuar implementando CSS estándar, comparar con Chromium y actualizar esos dos documentos; no declarar 100% mientras el inventario siga mostrando brechas.

## Trabajo publicado en esta ronda

- `7f36ffe` — `justify-self` de Grid RTL: `safe/unsafe`, `self-start/end`, tracks implícitos y auto-placement comparados con Chromium.
- `2355501` — `align-items`/`align-self` de Grid: overflow seguro e inseguro en ambos ejes.
- `7963826` — Flexbox: overflow `safe/unsafe` en alineación principal, cruzada y multilínea; reverse, RTL y bordes propios del item.
- `0ea85ae` — bloques normales: `justify-self`/`justify-items`, ancho automático ajustado al contenido, LTR/RTL, márgenes y overflow.
- `b4c8355` — colapso de márgenes de bloque a través de cajas vacías y cadenas anidadas; `absolute`/`fixed` ahora actúan como barreras de colapso.

Los commits anteriores de esta línea incluyen correcciones de sticky en Grid, Flexbox y tablas, inset duplicado de hijos posicionados y tracks RTL implícitos; ver `git log --oneline`.

## Verificación

Pasaron `typecheck`, build, comparación de margen de bloque contra Chromium (siete grupos), `test:css-block-justify-self`, `test:css-flex-safe-alignment` y `test:css-float-layout`. También pasaron las comparaciones focalizadas de escritura vertical de bloques, Grid complejo, auto-min de Flexbox, aspect-ratio de Flexbox, Grid RTL, sticky y scroll state en sus respectivas iteraciones.

`npm test` no terminó: el renderer de Chromium seguía usando CPU tras 3 min 41 s y se detuvo. `npm run test:features` tampoco terminó en esta ronda. Ninguna de esas dos suites debe citarse como aprobada.

## Pendientes claros

- Colapso de márgenes todavía marcado parcial en `COMPATIBILITY.md`: ampliar clearance, floats y fragmentación, además de comprobar interacciones de márgenes vacíos y escapes en todo el flujo.
- Grid aún marca parciales las interacciones complejas de pistas implícitas y `writing-mode` vertical. Extender las comparaciones de alineación Grid fuera de escritura horizontal.
- Flexbox requiere más casos de `writing-mode`, dirección RTL, wrapping por columnas y overflow de alineación.
- `@container`, `@scope`, CSS Nesting, SVG 3D, texto vertical y otras áreas parciales siguen detalladas en `COMPATIBILITY.md`.
- `justify-self` de bloque se implementó para hijos block en contenedores de escritura horizontal; el comportamiento en contenedores verticales queda fuera de esa implementación.

## Continuación recomendada

Elegir una brecha oficial de `COMPATIBILITY.md`, crear una comparación pequeña contra Chromium que cubra la caja completa y los casos de overflow, corregir el algoritmo, correr pruebas focalizadas, actualizar el inventario y publicar un commit. No gastar tiempo en una suite completa si se queda consumiendo CPU sin progreso observable.

## Checkout y push

El checkout local usa la rama `work`; no tiene rama local `main`. Los cambios publicados se subieron explícitamente con:

```sh
git push origin HEAD:refs/heads/main
```

`dist/` es salida local de build y no se debe añadir al commit.
