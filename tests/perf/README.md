# Scripts de rendimiento

Medidas del motor de Aurora sobre el documento objetivo (`public/target/`).
No forman parte de la suite de corrección: sirven para comparar antes y
después de una optimización. Todos usan el cliente CDP propio (`tests/cdp.mjs`)
y necesitan el preview sirviendo en `http://127.0.0.1:3000`.

```sh
node tests/perf/phases.mjs     # coste de una pasada: cascada, layout, pintado
node tests/perf/tick.mjs       # tick medio, peor tick y fps con animaciones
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

## Cifras de referencia (desktop 1440×900)

| Medida | Antes de optimizar | Ahora |
| --- | --- | --- |
| Recascada completa | ~523 ms | ~218 ms |
| Layout de una pasada | ~175 ms | ~100 ms |
| Tick medio | ~54 ms | ~21 ms |
| Fotogramas por segundo | 9 | 21 |
| Cierre del modal (Esc) | ~1,3 s | ~340 ms |
