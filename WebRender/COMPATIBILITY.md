# Matriz de compatibilidad

Leyenda: **Implementado** = usado y probado; **Parcial** = funciona con limitaciones documentadas; **Pendiente** = no implementado.

## HTML y DOM

| Capacidad | Estado | Notas |
|---|---|---|
| Tokenización de etiquetas/atributos/texto | Implementado | Scanner propio, no regex como parser. |
| Entidades HTML | Parcial | Numéricas y named subset; no catálogo completo WHATWG. |
| Comentarios, doctype, void y raw text | Implementado | `script`, `style`, `title`, `textarea`. |
| HTML malformado | Parcial | Cierres implícitos básicos; sin adoption agency/foster parenting. |
| Document/Element/Text/ParentNode | Implementado | Relaciones, inserción, eliminación, clonado y serialización. |
| `getElementById`, query, closest, matches | Implementado | Selectores propios. |
| `classList`, dataset, style | Implementado | Dataset usa Proxy en el runtime guest. |
| `innerHTML`, `outerHTML`, `textContent` | Implementado | Fragmentos sin wrapper artificial. |
| `children`, `parentElement`, hermanos | Implementado | |
| Template, Shadow DOM, custom elements | Pendiente | |

## CSS

| Capacidad | Estado | Notas |
|---|---|---|
| Reglas, declarations, comments, at-rules | Implementado | Parser por bloques y declaraciones top-level. |
| Selectores tag/id/class/attr | Implementado | Operadores `=`, `~=`, `|=`, `^=`, `$=`, `*=`. |
| Combinadores ` `, `>`, `+`, `~` | Implementado | |
| `:not`, `:is`, `:where`, `:has` | Parcial | Casos comunes; sin todas las formas forgiving. |
| `:nth-*`, first/last/only, empty, root | Implementado | |
| Estados hover/active/focus/checked/disabled | Implementado | Estado puente desde eventos/atributos. |
| Cascada, especificidad, orden, importancia | Implementado | |
| Herencia y UA defaults | Implementado | |
| Variables CSS y `calc()` | Implementado | Aritmética y min/max/clamp básicos. |
| Shorthands margin/padding/border/background/font | Parcial | Expansión práctica; no todos los valores complejos. |
| `@media` | Implementado | width/height/orientation/pointer/preferencias básicas. |
| `@supports` | Parcial | Evaluación conservadora. |
| `@keyframes`, transitions | Parcial | Propiedades seleccionadas y una animación por elemento. |
| Pseudoelementos before/after | Parcial | Contenido textual/attr; posicionamiento básico. |
| Container queries, nesting, layers | Pendiente | |

## Layout

| Capacidad | Estado | Notas |
|---|---|---|
| Normal flow y block formatting | Implementado | Colapso de márgenes práctico. |
| Box model, width/height, min/max | Implementado | px/%/em/rem/vw/vh/calc. |
| Inline formatting | Parcial | Runs medidos, wrapping y saltos; atomic inline limitado. |
| Texto y line-height | Implementado | Canvas `measureText`, herencia, align, spacing. |
| Flexbox | Parcial | row/column, grow/shrink/basis, justify/align/auto margins. Wrap e intrínseco incompletos. |
| CSS Grid | Parcial | `repeat`, `fr`, gaps, spans simples y align center/end. |
| Tablas | Parcial | Filas/columnas por contenido; sin spans completos. |
| static/relative | Implementado | |
| absolute/fixed | Parcial | Containing block simplificado. |
| sticky | Parcial | Desplazamiento vertical básico. |
| Overflow y clipping | Parcial | Clip de pintura; scroll containers limitados. |
| Float, columnas, vertical writing | Pendiente | |

## Pintura

| Capacidad | Estado | Notas |
|---|---|---|
| Canvas 2D | Implementado | Superficie propia, DPR configurable. |
| Fondos, colores, gradientes | Implementado | Linear/radial con stops implícitos. |
| Bordes, radios, sombras | Implementado | Sombras blur/offset; border-collapse no exacto. |
| Texto, decoraciones, focus outline | Implementado | |
| Imágenes y object-fit | Implementado | CORS y decode con errores. |
| Opacidad | Implementado | |
| Transforms 2D | Implementado | translate/scale/rotate/skew/matrix. |
| Transforms 3D, perspective | Pendiente | |
| Stacking contexts | Parcial | Orden por posición/z-index; sin contextos completos. |
| SVG | Parcial | Formas básicas, path, texto, grupos y transforms. |
| Filters, masks, clip-path, blend modes | Pendiente | |

## JavaScript y eventos

| Capacidad | Estado | Notas |
|---|---|---|
| ECMAScript, clases, closures, async/await | Implementado | QuickJS. |
| Promesas y jobs | Implementado | |
| Timers y RAF | Implementado | Límites de cantidad y CPU. |
| DOM bridge | Implementado | APIs mínimas y extensiones prácticas. |
| Eventos click/pointer/keyboard/focus/form/scroll | Implementado | Captura/bubbling/preventDefault/stopPropagation. |
| `fetch` | Parcial | Texto/JSON, sin credenciales; sin streaming. |
| Módulos ECMAScript | Pendiente | Se registra advertencia. |
| Observers, workers, WebComponents | Pendiente | |

## Recursos y plataforma

| Capacidad | Estado | Notas |
|---|---|---|
| Hojas CSS y scripts externos | Implementado | Mismo documento objetivo. |
| Fuentes locales/remotas | Implementado | `FontFace`, sujeto a CORS. |
| Imágenes locales/remotas | Implementado | Límite y errores visibles. |
| `<picture>`, source, audio/video | Pendiente | |
| Consola, inspector, captura | Implementado | UI host semántica. |
| Alternativa semántica completa del Canvas | Pendiente | |
