# Decisiones técnicas

## 1. Canvas 2D como superficie, no como motor

Canvas recibe órdenes de pintura del `PaintEngine`. El layout y la cascada no se delegan en APIs DOM del navegador anfitrión. Esto permite inspeccionar y probar cada decisión, aunque exige implementar gradualmente características complejas.

## 2. QuickJS/WASM para JavaScript

Se eligió QuickJS frente a evaluar código en el contexto global del host porque ofrece:

- Runtime y heap separados.
- Límites de memoria, pila y CPU.
- Interrupción de bucles infinitos.
- ECMAScript moderno, promesas y async/await.
- Un puente explícito hacia el DOM propio.

El WASM se importa con Vite como recurso y se instancia con `locateFile` para evitar que el servidor de desarrollo devuelva HTML en lugar de WebAssembly.

## 3. DOM propio con wrappers guest

El código del objetivo no recibe objetos JavaScript del host. Recibe IDs y wrappers `Node`/`Element`/`Document` dentro de QuickJS. Un Proxy implementa `dataset`; los listeners se guardan como handles dupados y se invitan con presupuestos de CPU.

## 4. Parser HTML por scanner y pila

No se usa una expresión regular para sustituir el árbol HTML. El scanner reconoce tags, atributos, comillas, comentarios, raw text y entidades; el tree builder mantiene una pila y aplica cierres implícitos básicos. La adopción de formato completa queda pendiente.

## 5. CSS parser reutilizable

Las reglas se separan por bloques balanceados y las declaraciones por terminadores top-level. Los selectores tienen su propio parser y cálculo de especificidad. Los shorthands se expansionan para que layout y pintura consuman propiedades consistentes.

## 6. Invalidación conservadora

Una mutación invalida el documento completo. Es menos eficiente que una invalidación granular, pero reduce estados inconsistentes durante el desarrollo y permite establecer primero una línea base de fidelidad.

## 7. Flexbox y Grid incrementales

La primera versión prioriza crecimiento, gaps, `fr`, dirección y alineación. No se afirma paridad: wrapping, intrínsecos y colocación avanzada quedan explícitamente como parciales.

## 8. CDP en lugar de Playwright

La automatización usa el protocolo nativo de Chromium. Evita una dependencia de testing adicional y permite enviar eventos reales, evaluar en el contexto del renderizador y capturar superficies directamente.

## 9. Recursos con límites

Texto limitado a 4 MiB, imágenes con CORS y decode, fuentes mediante `FontFace`, scripts sin credenciales. Los errores se muestran en la consola del renderizador.

## 10. Documento objetivo compartido

`target.html`, `public/assets/site.css` y `public/assets/site.js` son los mismos archivos que abre un navegador convencional y que carga el motor. No existe una variante simplificada.

## 11. Datos sintéticos

La marca Nodo, sus métricas y su panel son material de prueba. Se etiquetan como sintéticos para no fabricar evidencia comercial.

## 12. Secuencia de navegadores en pruebas

Las pruebas CDP cierran un Chromium antes de abrir el siguiente. En el portátil actual esto es necesario para no agotar la RAM disponible.

## 13. Build multipágina

Vite usa entradas explícitas para `index.html` y `target.html`. Sin ello, la compilación de producción omitía el documento objetivo y el preview terminaba cargando el renderizador sobre sí mismo.
