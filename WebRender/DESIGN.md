---
name: WebRender
description: Estación de trabajo de un motor de renderizado web propio.
colors:
  zone-0: "#090b10"
  zone-1: "#0d1017"
  zone-2: "#121620"
  zone-3: "#181d29"
  zone-4: "#202635"
  zone-5: "#2b3243"
  zone-6: "#3a4255"
  zone-7: "#778097"
  zone-8: "#aab3c4"
  zone-9: "#d5dbe5"
  zone-10: "#f1f2ed"
  magenta: "#f05bd8"
  cyan: "#63ddd2"
  lime: "#c4ef72"
  amber: "#f3bd68"
  critical: "#ff7c78"
  primary-ink: "#1c0b19"
  primary-hover: "#ff83e5"
  canvas: "#ffffff"
  line: "rgba(181, 189, 205, 0.16)"
  line-subtle: "rgba(181, 189, 205, 0.06)"
  canvas-ring: "rgba(255, 255, 255, 0.14)"
  canvas-shadow: "rgba(0, 0, 0, 0.42)"
  error-text: "#ffaaa7"
typography:
  body:
    fontFamily: "WR UI, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: "WR UI, Segoe UI, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 650
  label:
    fontFamily: "DejaVu Sans Mono, SFMono-Regular, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    letterSpacing: "0.08em"
  brand:
    fontFamily: "WR UI, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
  icon:
    fontFamily: "WR UI, Segoe UI, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
rounded:
  micro: "1px"
  xs: "3px"
  sm: "4px"
  control: "5px"
  md: "6px"
  lg: "7px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
components:
  button-primary:
    backgroundColor: "{colors.magenta}"
    textColor: "{colors.zone-0}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-secondary:
    backgroundColor: "{colors.zone-3}"
    textColor: "{colors.zone-9}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  panel:
    backgroundColor: "{colors.zone-1}"
    textColor: "{colors.zone-9}"
    rounded: "{rounded.sm}"
---

# Design System: WebRender

## Overview

**Creative North Star: "Darkroom exposure record"**

La interfaz es una estación de trabajo densa, no un escaparate. Once tonos neutros forman una rampa de exposición; el magenta identifica la selección y la acción principal, el cian el DOM, el lima el layout y el ámbar una limitación. La organización es la de una herramienta de desarrollo: barra de carga, área de trabajo, inspector y consola.

**Key Characteristics:**
- Densidad alta con texto funcional legible.
- Bordes de 1 px y separación por zonas, no tarjetas flotantes.
- Una acción magenta por vista.
- Datos técnicos en cifras tabulares/monoespaciadas.

## Colors

La rampa `zone-0`…`zone-10` sirve fondos, superficies, bordes y texto. El magenta se reserva para foco, selección y acción principal. Cian/lima/ámbar son códigos de estado, no decoración.

## Typography

WR UI (Noto Sans autoalojada) para controles y lectura; DejaVu Sans Mono para IDs, dimensiones, estilos y logs. Títulos de panel 12 px, cuerpo 13 px, etiquetas 12 px. Nunca bajar de 12 px el texto funcional.

## Layout

Rejilla principal de dos columnas: lienzo flexible y inspector de 326 px; consola inferior de 194 px. Topbar de 66 px, barra de viewport de 48 px y statusbar de 28 px. A 820 px la estación se apila en lienzo, inspector y consola.

## Elevation & Depth

La profundidad procede de la rampa tonal y hairlines. Solo el lienzo y el diálogo tienen sombra externa; no hay sombras en cada panel.

## Shapes

Radios 4–7 px en la herramienta. Los botones son rectángulos precisos, no píldoras. El documento objetivo mantiene su propio sistema visual y no hereda estos tokens.

## Components

### Buttons
Primario magenta, secundario zona-3, foco magenta de 2 px. Hover aclara una zona y nunca cambia la geometría.

### Panels
Superficie zona-1, encabezado con padding de 8 px y borde inferior hairline. Inspector y consola comparten la misma retícula.

### Inputs
Fondo zona-0, borde visible, radio 4–6 px. Los campos numéricos conservan etiquetas visibles.

### Canvas
Área blanca con sombra perimetral; el foco se dibuja fuera del lienzo. En modo bare desaparece el chrome y el lienzo ocupa el viewport.

## Do's and Don'ts

### Do:
- Mantener el texto funcional en 11 px o más.
- Usar magenta con moderación y para estado/acción.
- Conservar la retícula y los hairlines entre áreas.

### Don't:
- Convertir el documento objetivo en chrome de la herramienta.
- Usar tarjetas con sombra para cada panel.
- Afirmar compatibilidad no verificada.
