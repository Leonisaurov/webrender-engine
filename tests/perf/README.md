# Scripts de rendimiento

Medidas del motor de Aurora sobre el documento objetivo (`public/target/`).
No forman parte de la suite de corrección: sirven para comparar antes y
después de una optimización. Todos usan el cliente CDP propio (`tests/cdp.mjs`)
y necesitan el preview sirviendo en `http://127.0.0.1:3000`.

```sh
node tests/perf/phases.mjs     # coste de una pasada: cascada, layout, pintado
node tests/perf/tick.mjs       # tick medio, peor tick y fps con animaciones
node tests/perf/paint.mjs      # promedio de pintura y cajas por frame
node tests/perf/container-queries.mjs # costo de cascada/layout con @container
node tests/perf/container-units.mjs  # costo de cascada/layout con unidades cq*
node tests/perf/scope.mjs     # costo de cascada/layout con @scope
node tests/perf/paintprofile.mjs # perfil CPU del pintor
node tests/perf/esc.mjs        # retraso del cierre del modal con Esc
node tests/perf/profile.mjs    # perfil CPU de una acción (por defecto Esc)
```

Variables de entorno útiles:

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `AURORA_VW` / `AURORA_VH` | `1440` / `900` | tamaño del viewport (móvil: `375` x `812`) |
| `AURORA_DOC` | `/target/index.html` | documento a cargar |
| `AURORA_URL` | `http://127.0.0.1:3000` | base del preview |
| `PERF_SECONDS` | `5` | duración de la medición de ticks |
| `PERF_RUNS` | `3` | repeticiones del cierre del modal |
| `PERF_ACTION` | `esc` | acción a perfilar (`esc`, `layout`) |
| `CONTAINER_ELEMENTS` | `1000` | descendientes usados por `container-queries.mjs` |
| `CQ_UNIT_ELEMENTS` | `1000` | descendientes usados por `container-units.mjs` |
| `CQ_UNIT_RUNS` | `7` | pares de muestras de `container-units.mjs` |
| `SCOPE_ELEMENTS` | `1000` | descendientes usados por `scope.mjs` |
| `SCOPE_RUNS` | `5` | muestras por variante en `scope.mjs` |

## Medición actual (Chromium, preview local)

Las mediciones de abajo corresponden al build minificado de 521.1 kB. El build
actual mide 531.4 kB; no se repitieron los benchmarks durante esta iteración.
Los resultados varían con la carga de la máquina y sirven como línea base local,
no como garantía.

| Medida | Desktop 1440×900 | Móvil 375×812 |
| --- | ---: | ---: |
| Recascada completa (`phases.mjs`, mediana de 3) | 27 ms | — |
| Recascada incremental | 0 ms | — |
| Layout de una pasada (`phases.mjs`, mediana de 3) | 19 ms | — |
| Pintura completa (`phases.mjs`, mediana de 3) | 42 ms | — |
| Pintura media dinámica (`paint.mjs`, mediana de tres corridas de 4 s; 240 frames) | 12.5 ms | — |
| Tick medio dinámico (4 s) | 11.9 ms | 2.5 ms |
| Peor tick (4 s) | 19 ms | 6 ms |
| FPS observado | 61 | 61 |
| Ticks sobre 50 ms | 0 | 0 |

La prueba de contenedores agrega 1000 descendientes a la página objetivo. En
una corrida reciente, cascada más layout tardó 71 ms sin consulta y 88 ms con
`@container`; el estado agrupado necesitó 1002 evaluaciones. Estas cifras
incluyen el trabajo del documento completo y fluctúan con la carga de la VM.

La prueba de `@scope` compara reglas equivalentes sobre 1000 descendientes con
orden alternado y 7 pares de muestras. La última corrida midió una diferencia
mediana emparejada de +0.3 ms para el alcance. Incluye la página objetivo y el
layout completo; es una observación de esta VM, no una garantía de rendimiento.

`container-units.mjs` compara 1000 elementos con ancho fijo frente a `10cqi`,
con el orden alternado en siete pares. El resultado mide recascada y layout del
documento completo; las unidades pueden provocar una pasada extra cuando el
tamaño del contenedor cambia. En la última corrida, la diferencia mediana
emparejada fue +4.8 ms (64.8 ms con ancho fijo, 68.8 ms con `10cqi` como medianas
independientes). Es una medición de esta VM y el documento completo.

El perfil instrumentado suma tiempos anidados y no equivale a un frame normal.
La caché del `backdrop-filter` deja una repintura estática repetida en 2.1 ms en
`paintprofile.mjs`. Con el blob animado del ejemplo moviéndose detrás del header,
el blur se vuelve a componer y la pintura dinámica mediana queda en 12.5 ms; esa
captura es el costo dominante que queda en esta página. El reloj del documento
usa una ruta paint-only para texto
`HH:MM:SS` con
`font-variant-numeric: tabular-nums`: el motor actualiza el fragmento y conserva
su caja si el ancho medido coincide. Una prueba confirma cero llamadas a layout
para ese cambio. Otras mutaciones de texto siguen recalculando la geometría.

La auditoría de la página completa mantiene diferencias de altura menores a
0.66 px en cinco tamaños y diferencias visuales de 0.85–1.39%. En sitios
externos, Wikipedia marca 6.67% en diez posiciones de scroll; su altura coincide
con Chromium y no hubo errores de consola. El puntaje de píxeles es sensible al
rasterizado de texto y a contenido multimedia, por lo que se conserva junto con
la comparación geométrica y la revisión de capturas. Las medidas se tomaron en
una máquina virtual; no incluyen red, arranque, memoria ni batería y no son
pruebas en Android físico.

Para comparar el documento con scripts y animaciones congelados se puede usar
`AURORA_DOC='/target/index.html?static=1'`; ese perfil no sustituye al dinámico.
