# MISIÓN: Aurora Browser — Navegador Android independiente con motor de renderizado propio

## 1. Contexto y objetivo fundamental

Vas a trabajar sobre el siguiente repositorio:

https://github.com/Leonisaurov/webrender-engine

Este repositorio contiene Aurora, nuestro motor de renderizado web propio, desarrollado en TypeScript, con implementación propia de HTML, CSS, DOM, layout, pintura, eventos, SVG, animaciones y ejecución de JavaScript mediante QuickJS.

Tu misión es convertir este motor en la base de un navegador web Android completamente funcional, autónomo, instalable y extensible.

No quiero una demostración conceptual, un simple visor HTML, una PWA empaquetada ni una interfaz que delegue la navegación a otro navegador.

Quiero construir nuestro propio navegador Android, de la misma manera que Firefox utiliza Gecko o Chrome utiliza Blink, pero utilizando Aurora como su motor.

El objetivo es que Aurora deje de necesitar otro navegador para funcionar y pueda ejecutarse directamente sobre Android.

Debes encargarte del proyecto de principio a fin: investigación, arquitectura, implementación, compilación, pruebas, optimización, documentación y distribución.

## 2. Independencia respecto al desarrollo principal

IMPORTANTE: otro agente está trabajando activamente en la rama `main`, mejorando la compatibilidad, arquitectura y funcionalidad general del motor.

No debes interferir con su trabajo.

- Crea una rama independiente denominada `feat/android-browser`.
- Parte de la versión más reciente disponible de `origin/main`.
- Utiliza un worktree independiente si el entorno lo permite.
- Nunca hagas push directamente a `main`.
- Nunca sobrescribas o reviertas el trabajo de otros agentes.
- Realiza commits pequeños, coherentes y frecuentes.
- Publica periódicamente el progreso en tu rama.
- Integra regularmente las mejoras de `origin/main` mediante merges controlados y pruebas de regresión.
- No utilices force push ni operaciones destructivas sobre ramas compartidas.
- Al finalizar, crea un pull request detallado, pero no lo fusiones automáticamente.

Diseña tu implementación de manera modular para minimizar los conflictos futuros con la rama principal.

## 3. Restricciones arquitectónicas innegociables

El navegador debe utilizar realmente Aurora para interpretar, procesar y renderizar los sitios web.

Queda prohibido utilizar como motor de navegación o renderizado:

- Android WebView.
- Chromium o Blink.
- GeckoView o Gecko.
- WebKit.
- Crosswalk.
- Un navegador headless oculto.
- Un servidor remoto que renderice páginas.
- Capturas de pantalla de páginas renderizadas por otro motor.
- Iframes o navegadores embebidos.
- Soluciones que oculten cualquiera de estos mecanismos.

Estas restricciones también se aplican al alojamiento del propio código de Aurora: la APK final no debe necesitar un WebView para ejecutar el motor.

Se permite utilizar bibliotecas especializadas para tareas de bajo nivel, como rasterización, ejecución de lenguajes, procesamiento de imágenes, tipografía, criptografía, protocolos de red o almacenamiento.

No confundas utilizar un rasterizador con utilizar un motor de navegador.

Puedes utilizar Android Canvas, Skia, HarfBuzz, FreeType, OpenGL ES, Vulkan u otras soluciones justificadas, siempre que Aurora siga siendo responsable de las decisiones de renderizado.

La interfaz del navegador también debe ser nativa o ejecutarse mediante un sistema independiente de los motores web prohibidos.

## 4. Fase inicial: auditoría exhaustiva

Antes de modificar código, estudia la totalidad de la arquitectura existente.

Revisa especialmente:

- `src/engine/engine.ts`
- `src/engine/html/`
- `src/engine/dom/`
- `src/engine/css/`
- `src/engine/layout/`
- `src/engine/paint/`
- `src/engine/text/`
- `src/engine/svg/`
- `src/engine/js/`
- `src/engine/events/`
- `src/engine/resources/`
- `src/engine/animation/`
- `src/ui/`
- `scripts/`
- `tests/`
- `package.json`
- `ARCHITECTURE.md`
- `COMPATIBILITY.md`
- `STATUS.md`
- `DECISIONS.md`
- `TESTING.md`
- `ROADMAP.md`

No asumas que la documentación refleja fielmente el estado actual. Contrástala con el código y las pruebas.

Identifica todas las dependencias del navegador anfitrión, incluyendo:

- Canvas 2D y superficies offscreen.
- DOM del anfitrión.
- Eventos del sistema.
- Carga y decodificación de imágenes.
- Fuentes y métricas tipográficas.
- WebAssembly.
- QuickJS.
- Fetch y networking.
- Temporizadores.
- requestAnimationFrame.
- Almacenamiento.
- APIs de URL.
- APIs criptográficas.
- APIs de canvas expuestas a los documentos.

Clasifica cada dependencia como:

1. Portable directamente.
2. Reemplazable mediante adaptador.
3. Requiere implementación propia.
4. Requiere una dependencia especializada.

Genera un documento de arquitectura y una matriz de trabajo.

No te detengas después de generar estos documentos. Continúa inmediatamente con la implementación.

## 5. Independización del motor: capa de plataforma

Crea una abstracción de plataforma que permita ejecutar Aurora en múltiples entornos.

La arquitectura conceptual deberá aproximarse a:

    Aplicación Android
            |
       Browser Core
            |
       Aurora Engine
            |
       Platform Abstraction
            |
       Android Backend

Conserva el backend web existente para que el renderizador actual siga funcionando.

Diseña interfaces equivalentes a:

- PlatformHost
- GraphicsBackend
- TextBackend
- ResourceBackend
- NetworkBackend
- StorageBackend
- InputBackend
- SchedulerBackend
- ScriptRuntime
- SurfaceBackend
- ImageDecoder
- FontProvider

Estos nombres son orientativos. Adáptalos a la arquitectura real.

El motor central no debería depender directamente de objetos del navegador anfitrión.

No implementes nuevamente todo Aurora en otro lenguaje salvo que demuestres que resulta estrictamente necesario.

Prioriza reutilizar el núcleo TypeScript existente, compilándolo y ejecutándolo mediante un runtime independiente compatible con Android.

Investiga y compara alternativas como:

- QuickJS nativo.
- QuickJS-NG.
- JavaScriptCore independiente.
- Otros runtimes ligeros integrables mediante JNI.
- Compilación anticipada cuando sea viable.

Evalúa las necesidades reales del motor, incluyendo módulos, asincronía, WebAssembly, interacción con código nativo y compatibilidad con las dependencias actuales.

No supongas que QuickJS puede ejecutar directamente cualquier dependencia WebAssembly utilizada por Aurora.

Distingue rigurosamente entre el runtime privilegiado que ejecuta el motor y el runtime no privilegiado que ejecuta el JavaScript de las páginas.

Nunca permitas que el código de una página acceda directamente al runtime del motor o a las APIs nativas de Android.

## 6. Backend gráfico Android

Implementa un backend gráfico real que permita pintar el resultado calculado por Aurora directamente sobre una superficie Android.

Investiga Android Canvas, Skia u otras alternativas, eligiendo la que ofrezca el mejor equilibrio entre:

- Rendimiento.
- Tamaño.
- Fidelidad.
- Consumo energético.
- Mantenibilidad.
- Portabilidad.

Debe soportar todas las primitivas utilizadas actualmente por el motor:

- Rectángulos y formas.
- Paths.
- Texto.
- Imágenes.
- Gradientes.
- Sombras.
- Blur y filtros.
- Transformaciones.
- Clipping.
- Opacidad.
- Composición de capas.
- SVG.
- Superficies offscreen.
- Scrollbars.
- Bordes y radios.
- Antialiasing.

Evita realizar una llamada JNI por cada operación de dibujo cuando esto represente un cuello de botella. Considera display lists, buffers de comandos, operaciones agrupadas y cachés.

Implementa correctamente:

- Device pixel ratio.
- Diferencias entre píxeles CSS y píxeles físicos.
- Escalado.
- Cambios de resolución.
- Rotación.
- Viewport móvil.
- Visual viewport.
- Redimensionamiento al abrir el teclado.
- Sincronización con el refresco de pantalla.
- Invalidación selectiva.
- Composición eficiente.

No aceptes un backend que únicamente permita dibujar rectángulos y texto básico.

## 7. Tipografía y recursos

Implementa una capa de texto capaz de soportar:

- Medición tipográfica.
- Fuentes del sistema.
- Fuentes web.
- @font-face.
- Fallback de fuentes.
- Unicode.
- Emojis.
- Kerning y ligaduras.
- Texto bidireccional.
- Escrituras complejas.
- Saltos de línea.
- Selección y posicionamiento de texto.

Utiliza los sistemas nativos de Android o bibliotecas especializadas cuando resulte apropiado.

Implementa carga y decodificación de recursos web, incluyendo imágenes, SVG y formatos de fuentes requeridos por el motor.

No delegues el layout del texto o de los documentos a otro motor web.

## 8. Networking y navegación real

Implementa una infraestructura de navegación completa para que el navegador pueda cargar sitios web reales directamente desde Internet.

Debe incluir:

- HTTP y HTTPS.
- Validación de certificados TLS.
- Redirecciones.
- Resolución de URLs relativas.
- Cabeceras HTTP.
- Compresión.
- Caché.
- Cookies.
- Sesiones.
- Descargas.
- Subrecursos.
- Cancelación de solicitudes.
- Timeouts.
- Navegaciones concurrentes.
- Formularios GET y POST.
- Manejo de errores.
- Historial y navegación mediante enlaces.
- Recarga y navegación hacia atrás y adelante.

Implementa políticas de seguridad web, incluyendo:

- Same-Origin Policy.
- CORS.
- Content Security Policy.
- Restricciones de contenido mixto.
- Separación de almacenamiento por origen.
- Protección de cookies.
- Validación de esquemas de URL.
- Restricción de acceso a archivos locales.
- Control de permisos.

No desactives TLS, CORS u otras protecciones simplemente para que una página funcione.

Las APIs web disponibles en el motor, como Fetch, XMLHttpRequest o WebSocket, deberán conectarse progresivamente a esta infraestructura bajo las políticas de seguridad correspondientes.

Evita duplicar innecesariamente los subsistemas del motor principal.

## 9. Aplicación Android

Construye una aplicación Android completa, ligera, moderna, agradable y funcional.

Nombre provisional: Aurora Browser.

La aplicación debe contener:

### Interfaz de navegación

- Barra de direcciones y búsqueda.
- Navegación atrás y adelante.
- Recarga y detención de carga.
- Indicador de progreso.
- Información de seguridad de la conexión.
- Pantallas de error propias.

### Gestión de pestañas

- Creación y cierre de pestañas.
- Cambio rápido entre pestañas.
- Vista general.
- Restauración de sesiones.
- Suspensión de pestañas inactivas.
- Modo privado con separación efectiva de datos.

### Funciones generales

- Marcadores.
- Historial.
- Descargas.
- Búsqueda dentro de la página.
- Página de inicio.
- Configuración.
- Tema claro, oscuro y automático.
- Modo escritorio.
- Compartir enlaces.
- Copiar y pegar.
- Menús contextuales.
- Apertura de enlaces externos.
- Integración como navegador predeterminado de Android.

### Interacción táctil

- Scroll fluido.
- Gestos multitáctiles.
- Pinch-to-zoom.
- Doble toque.
- Pulsación prolongada.
- Selección de texto.
- Enlaces.
- Formularios.
- Teclado virtual.
- IME y composición de texto.
- Eventos táctiles y pointer events.
- Accesibilidad mediante el árbol semántico de Aurora.

Ningún botón debe ser decorativo o simular funcionalidad.

Cada característica visible debe funcionar realmente.

## 10. Ejecución de JavaScript

Conserva QuickJS como punto de partida para la ejecución del JavaScript de las páginas, evaluando su integración nativa cuando corresponda.

El JavaScript debe operar sobre el DOM propio de Aurora.

Conserva y amplía los bindings existentes:

- document y window.
- DOM y CSSOM.
- Eventos.
- Timers.
- Promesas y microtareas.
- requestAnimationFrame.
- Location.
- History.
- Navigator.
- Storage.
- Formularios.
- Networking.
- Observadores.
- APIs necesarias para sitios dinámicos.

Implementa aislamiento de contextos por documento y origen según corresponda.

Gestiona correctamente la destrucción de contextos, cambios de navegación, callbacks pendientes y liberación de recursos.

Prepara mecanismos de aislamiento adicionales, incluyendo procesos de renderizado separados cuando resulte viable.

La aplicación no debe congelarse por un bucle infinito, una página maliciosa, un documento excesivamente grande o un consumo descontrolado de memoria.

Antes de recomendar navegación general con sitios no confiables, verifica que los mecanismos de aislamiento y seguridad sean suficientes. Si no lo son, identifica claramente el producto como experimental.

## 11. Compatibilidad y evolución del motor

No centres el proyecto exclusivamente en la página de demostración Nebula Labs.

Construye un navegador generalista.

Utiliza:

- La suite existente de Aurora.
- Web Platform Tests seleccionados.
- Documentos HTML/CSS independientes.
- Sitios web estáticos reales.
- Sitios con formularios.
- Sitios responsivos.
- Sitios dinámicos con JavaScript.
- Fixtures reproducibles de páginas complejas.

Usa Chromium y Firefox exclusivamente como referencias externas de pruebas, nunca como componentes de la APK final.

Mide diferencias visuales, geométricas, funcionales y de comportamiento.

Cuando un sitio falle, identifica la causa general. No añadas hacks específicos para ese sitio.

No confundas la falta de compatibilidad del motor principal con un fallo del backend Android. Clasifica correctamente ambos problemas.

Mantén una matriz de compatibilidad verificable.

## 12. Rendimiento y consumo de recursos

Aurora Browser debe aspirar a ser un navegador ligero y eficiente, no una aplicación innecesariamente pesada.

Optimiza:

- Tiempo de arranque.
- Tiempo hasta el primer renderizado.
- Memoria por pestaña.
- CPU en reposo.
- Consumo energético.
- Renderizado durante scroll.
- Latencia de interacción.
- Cruces JNI.
- Cachés de texto e imágenes.
- Invalidación de estilos.
- Layout incremental.
- Dirty rectangles.
- Composición de capas.
- Gestión de pestañas inactivas.
- Liberación de recursos.

Establece benchmarks reproducibles.

Utiliza 60 FPS como objetivo en documentos de complejidad moderada y dispositivos capaces de sostenerlo, sin ocultar los resultados inferiores.

Evita incorporar frameworks gigantescos y dependencias innecesarias.

## 13. Compilación y CI/CD

Crea un sistema de compilación reproducible para Android.

Preferentemente:

- Gradle.
- Android SDK.
- Android NDK cuando sea necesario.
- CMake para componentes nativos.
- ARM64 como arquitectura prioritaria.
- x86_64 para pruebas automatizadas.
- ARMv7 si resulta viable.

Crea workflows de GitHub Actions capaces de:

1. Compilar y verificar Aurora.
2. Ejecutar las pruebas del motor.
3. Compilar los componentes nativos.
4. Generar una APK.
5. Arrancar un emulador Android.
6. Instalar la APK mediante ADB.
7. Ejecutar pruebas instrumentadas.
8. Realizar interacciones automatizadas.
9. Capturar screenshots, logcat y métricas.
10. Publicar los artefactos correspondientes.

Considera ReactiveCircus/android-emulator-runner u otra infraestructura apropiada.

Las pruebas no deben depender exclusivamente de que el usuario disponga de un teléfono físico.

Genera una APK debug instalable y configura la compilación release. No inventes credenciales de firma ni expongas secretos.

Publica los artefactos mediante GitHub Actions y, si tienes permisos suficientes, una prerelease identificada inequívocamente como experimental.

## 14. Estrategia de ejecución autónoma

Si dispones de subagentes, utiliza al menos seis frentes de trabajo simultáneos:

1. Independización del motor y abstracción de plataforma.
2. Backend gráfico y tipografía.
3. Runtime y bindings nativos.
4. Networking, navegación y seguridad.
5. Aplicación Android e interacción.
6. Compilación, CI, pruebas y auditoría.

Si no dispones de subagentes, ejecuta estos frentes de manera organizada e iterativa.

Cada frente deberá producir código funcional, pruebas y documentación.

Establece checkpoints persistentes dentro del repositorio para que el trabajo pueda continuar después de cualquier interrupción.

Mantén un registro de:

- Tareas completadas.
- Tareas pendientes.
- Fallos encontrados.
- Pruebas ejecutadas.
- Decisiones técnicas.
- Métricas.
- Próximos pasos.

No esperes confirmación del usuario al terminar cada fase.

## 15. Auditoría contra implementaciones falsas

Realiza continuamente auditorías de:

- Funcionalidades ficticias.
- Stubs y placeholders.
- Botones sin comportamiento.
- Pruebas que no prueban realmente lo anunciado.
- Resultados hardcodeados.
- Dependencias indirectas de WebView.
- Código muerto.
- Manejo incorrecto de errores.
- Fugas de memoria.
- Problemas de seguridad.
- Regresiones.
- Arquitectura innecesariamente compleja.

Inspecciona también el contenido de la APK y sus dependencias para demostrar que no incorpora motores web prohibidos.

La definición de éxito no es que el código compile, sino que el producto funcione.

## 16. Criterios de finalización

El proyecto no se considerará terminado hasta que:

- Exista una APK realmente instalable.
- La aplicación arranque correctamente en Android.
- Aurora se ejecute sin un navegador anfitrión.
- Las páginas sean interpretadas y pintadas por Aurora.
- Se puedan cargar sitios mediante URLs HTTP y HTTPS.
- HTML, CSS y JavaScript funcionen conforme a las capacidades verificadas del motor.
- Las páginas sean interactivas.
- Se pueda navegar, abrir pestañas y utilizar formularios.
- Las funciones esenciales del navegador estén implementadas y probadas.
- Existan pruebas automatizadas ejecutadas sobre Android.
- Existan benchmarks y resultados reproducibles.
- El backend web original continúe funcionando.
- La rama esté publicada.
- Exista documentación suficiente.
- Se haya creado un pull request con evidencias.

No declares compatibilidad universal si no puedes demostrarla. Las limitaciones inherentes al motor deberán documentarse y convertirse en trabajo pendiente concreto.

Si una tarea está bloqueada por permisos o infraestructura, continúa con las demás y deja instrucciones reproducibles para desbloquearla.

No reduzcas el alcance a una prueba de concepto.

## 17. Entregable final

Entrega:

- Código completo.
- Rama `feat/android-browser`.
- APK instalable.
- Sistema de compilación reproducible.
- Workflows de CI/CD.
- Pruebas automatizadas.
- Documentación de arquitectura.
- Matriz de compatibilidad.
- Informe de seguridad.
- Benchmarks.
- Capturas reales del navegador ejecutándose.
- Pull request.
- Registro de limitaciones verificadas.

Comienza ahora inspeccionando el repositorio, creando la rama correspondiente y ejecutando la suite de pruebas inicial.

No te limites a describir cómo lo harías.

Investiga, implementa, compila, ejecuta, prueba, corrige, optimiza y vuelve a verificar. Repite este ciclo hasta satisfacer los criterios de aceptación o identificar bloqueos reales que no puedas resolver con los recursos disponibles.