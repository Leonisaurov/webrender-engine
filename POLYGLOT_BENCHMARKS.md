# Benchmarks Polyglot

No hay todavía resultados de rendimiento comparables ni un benchmark Lua/JS controlado. No se publican cifras inferidas de compilación o del corpus diferencial.

Para una comparación reproducible, el siguiente trabajo debe medir, con el mismo Chromium y hardware:

1. Inicio en frío del runtime.
2. Tiempo de parseo/ejecución de un chunk fijo.
3. 10.000 lecturas/escrituras DOM a través de bindings.
4. 1.000 callbacks/timers y 1.000 reanudaciones Lua.
5. Heap máximo y recuperación tras `Engine.destroy()`.

Registrar versión de Chromium, commit, CPU, número de iteraciones, mediana y percentil 95. El intérprete AST y QuickJS no tienen exactamente las mismas semánticas; el benchmark debe comparar solo operaciones equivalentes y mantener el resultado separado del reporte de conformance.
