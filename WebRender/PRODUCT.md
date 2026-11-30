# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegado: HTML, CSS y JavaScript vanilla con Vite; Canvas 2D para pintado y QuickJS/WASM para ejecución aislada. La elección responde a la necesidad de control total sobre DOM, cascada, layout y pintado sin delegar el renderizado.

## Users

Desarrolladores e investigadores que necesitan comprender, depurar y comparar cómo un motor propio interpreta documentos HTML/CSS/JavaScript contemporáneos.

## Product Purpose

WebRender construye y expone un motor de renderizado web propio. Debe cargar el mismo documento que un navegador convencional, calcular su estructura, estilos, geometría y pintura, ejecutar su JavaScript en un entorno aislado y ofrecer evidencia medible de sus aciertos y limitaciones.

## Positioning

La superficie de Canvas es solo el dispositivo de dibujo. La tokenización HTML, el DOM, los selectores, la cascada, el árbol de cajas y las decisiones de pintura pertenecen al proyecto; QuickJS ejecuta ECMAScript, nunca renderiza HTML/CSS.

## Operating Context

Estación de trabajo local con un visor, consola, inspector, controles de viewport y comparación contra Chromium. El documento objetivo debe poder abrirse directamente y también cargarse en el motor.

## Capabilities and Constraints

- Dos páginas independientes: renderizador y documento objetivo compartido.
- Sin iframe, WebView, captura o imagen como sustituto del documento renderizado.
- Compatibilidad progresiva y declarada con honestidad; no se presume paridad con un navegador moderno.
- JavaScript aislado con límites de memoria, pila, CPU y temporizadores.
- Recursos locales y remotos sujetos a CORS y a límites de tamaño.
- Pruebas unitarias, interacción real y comparación visual automatizada.

## Brand Commitments

No hay identidad previa. El nombre del producto es WebRender. La página objetivo usa una marca ficticia y datos demostrativos sintéticos; no representa clientes, precios ni benchmarks reales.

## Evidence on Hand

Brief del proyecto, Chromium instalado como referencia y el documento `target.html` que se construirá como fixture compartida. No existen activos de marca, testimonios ni métricas comerciales reales.

## Product Principles

1. Evidencia antes que afirmación: una capacidad no se marca completa sin una prueba.
2. Separación estricta entre análisis, modelo, estilo, geometría, pintura y ejecución.
3. Genéricos antes que atajos específicos del documento de prueba.
4. Compatibilidad incremental sin eliminar capacidades anteriores.
5. Estado persistente para continuar tras una interrupción.

## Accessibility & Inclusion

El lienzo necesita una alternativa semántica y navegación por teclado. Los formularios, diálogos, tablas y controles de la página objetivo deben tener etiquetas, nombres accesibles, foco visible y objetivos táctiles suficientes.
