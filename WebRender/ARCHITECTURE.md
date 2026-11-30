# Arquitectura

## Principio rector

El navegador anfitrión aporta una superficie Canvas y APIs de red/fuente. No construye el DOM objetivo, no resuelve su CSS, no calcula su layout ni decide su pintura. QuickJS ejecuta ECMAScript y se comunica con el DOM propio mediante un puente de funciones.

## Flujo de renderizado

```text
URL / archivo
   │
   ▼
ResourceManager ──fetch──> HTML / CSS / JS / imágenes / fuentes
   │
   ▼
HTMLParser ──tokens──> TreeBuilder ──> Document / Element / Text
   │
   ▼
CSSParser ──rules──> StyleEngine ──cascada/especificidad/herencia──> computedStyle
   │
   ▼
LayoutEngine ──box tree──> posición, dimensión, líneas y scroll
   │
   ▼
PaintEngine ──Canvas 2D──> fondos, texto, bordes, imágenes, SVG y capas
   │
   ▼
EventSystem ──hit test──> JavaScriptRuntime ──listeners──> mutaciones DOM
                                                          │
                                                          └──> invalidación
```

## Módulos

| Ruta | Responsabilidad |
|---|---|
| `src/engine/dom.js` | Nodos propios, árbol, mutaciones, consultas, serialización y APIs DOM. |
| `src/engine/selectors.js` | Parser de selectores, combinadores, pseudoclases, especificidad y matching. |
| `src/engine/css/parser.js` | Tokenización de bloques/declaraciones, at-rules, medios, keyframes y shorthands. |
| `src/engine/css/style.js` | Cascada, herencia, variables, estilos calculados, UA defaults y medios. |
| `src/engine/css/values.js` | Longitudes, `calc()`, colores, transforms, curvas de animación. |
| `src/engine/text.js` | Fuentes Canvas, medida, line-height, tokenización y transformación de texto. |
| `src/engine/layout.js` | Árbol de cajas, flujo normal, inline, Flexbox, Grid, tablas y posicionamiento. |
| `src/engine/paint.js` | Orden de pintura, fondos, gradientes, sombras, bordes, texto, imágenes y SVG. |
| `src/engine/animation.js` | Transiciones y keyframes muestreados por tiempo. |
| `src/engine/resources.js` | Carga con límites, CORS, imágenes, hojas externas y `FontFace`. |
| `src/engine/runtime.js` | Aislamiento QuickJS, puente host, eventos, temporizadores, RAF y promesas. |
| `src/engine/runtime/guest.js` | Clases DOM expuestas dentro del mundo JavaScript. |
| `src/engine/events.js` | Hit testing, puntero, teclado, foco, formularios, scroll y navegación hash. |
| `src/engine/engine.js` | Orquestación, carga, invalidación, viewport y bucle de frames. |
| `src/app.js` | UI del renderizador, consola, inspector y controles. |
| `target.html` + `public/assets/site.*` | Documento objetivo compartido, CSS y JS externos. |

## Modelos separados

- **Declarado:** reglas CSS y atributos `style` permanecen separados.
- **Calculado:** `element.computedStyle` contiene valores resueltos; `_specified` conserva el valor ganador.
- **Geometría:** `LayoutBox` guarda márgenes, padding, bordes, contenido, hijos y líneas inline.
- **Pintura:** `PaintEngine` consume el árbol de cajas; no consulta el DOM del navegador anfitrión.

## Aislamiento JavaScript

QuickJS usa un runtime propio con:

- 64 MiB de memoria máxima.
- 512 KiB de pila.
- Deadline de 1 s por evaluación y 200 ms por callback.
- Máximo 200 temporizadores y 100 callbacks RAF.
- `fetch` sin credenciales y límite de texto de 4 MiB.

El mundo guest no recibe objetos del host directamente; recibe identificadores numéricos y clases wrapper con caché.

## Invalidación

La primera versión usa invalidación conservadora: una mutación marca el documento sucio y el siguiente frame recalcula estilos y layout. Es simple y verificable; la invalidación granular por subárbol queda pendiente.

## Pruebas

- Node `node:test` para componentes puros.
- CDP crudo sobre Chromium para interacción y captura.
- `pixelmatch` para diferencia de píxeles.
- Geometrías DOM de referencia frente a `LayoutEngine` para desplazamientos y dimensiones.
