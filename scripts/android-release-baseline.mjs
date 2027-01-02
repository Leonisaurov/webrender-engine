// Immutable distribution baseline. New releases require a separately verified append receipt.
export const ANDROID_RELEASE_BASELINE=Object.freeze([
  {
    "feed": {
      "schema": 1,
      "package": "dev.aurora.browser",
      "versionCode": 3,
      "versionName": "0.1.2",
      "size": 4741285,
      "sha256": "3cba1b83bcf5cc6963315b7f414b330a3054c76494bb15dbe76b22e26436a676",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-3.apk"
    }
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 4,
      "versionName": "0.1.3",
      "size": 4757756,
      "sha256": "b59e693188cdfa5c9b23a6dd094a6ec58eb4d1dcd7224bd0680e23205a2ea930",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-4.apk"
    }
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 5,
      "versionName": "0.1.4",
      "size": 4786428,
      "sha256": "6958fd96b03bb45c3a59d2d49511367f4ad1f77234c1e07508eacb3bd60a25b8",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk"
    }
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 6,
      "versionName": "0.1.5",
      "size": 4790524,
      "sha256": "c6f9934d608d16079f879ad2d8617996a68f73a3c599b9cd471bcecea532a7d9",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-6.apk"
    }
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 7,
      "versionName": "0.1.6",
      "size": 4790524,
      "sha256": "c0355efe828bd27daf4e8c2f12aa9fc97f28aa91604047c68fb6979094a78f4e",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-7.apk"
    }
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 8,
      "versionName": "0.1.7",
      "size": 4798716,
      "sha256": "7086c4aac070b25ad384d7e75a18b4ba9bf01b75d1505d5856946f6002eec252",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-8.apk"
    },
    "notes": "Corrige el borde de foco no solicitado, la lupa al activar el campo de búsqueda y el cursor de texto (parpadeo y posición). También permite el envío de formularios POST con codificación URL mediante interacción real del usuario. Validado en la actividad nativa de Android con teclado abierto, píxeles de la lupa, envío, redirecciones y paginación en pruebas controladas. La comprobación de la página de DuckDuckGo HTML por Internet no pudo completarse por falta de conectividad del emulador; no se afirma compatibilidad externa completa.",
    "sourceRevision": "5902139103b4622c46996988feab89a173dfe72e",
    "migrationRunId": 53210399614
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 9,
      "versionName": "0.1.8",
      "size": 4806908,
      "sha256": "496800e48f6d2c0256253320ebfb96996c58d7a23245992909dfe481287568a9",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-9.apk"
    },
    "notes": "Integra correcciones compartidas de CSS y maquetación provenientes de Linux y web: selectores estructurales con presupuesto preservado, fondos y degradados, saltos de línea y aislamiento del estado de dibujo. Actualiza el catálogo de comparación, incorpora diferencias rojo sobre blanco de dos vistas reales alineadas y elimina el botón redundante de la barra de direcciones; Enter y la acción Ir del teclado navegan. La comparación nativa, desplazamiento sincronizado, formularios, foco y lupa, siete ejemplos y DevTools pasaron pruebas controladas. La preferencia del sistema para el tema de página se aplica al cargar; se comprobó el tema claro en ambas vistas, no se afirma una prueba completa del tema oscuro de página ni de sitios externos.",
    "sourceRevision": "d1d0a2264bb9fedf81c98b17ad44050c89ba2a18",
    "migrationRunId": 53227539991
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 10,
      "versionName": "0.1.9",
      "size": 4811004,
      "sha256": "68ea6f292172c73aa6131856c4a2bdc6481266f72bbb69d93e8bae8f3a85845b",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-10.apk"
    },
    "notes": "Optimiza la construcción del documento con un parser más eficiente y el índice de reglas CSS. Añade un menú contextual táctil con acciones para enlaces y selección, copiar al portapapeles e inspeccionar, y evita exponer contraseñas. En pruebas controladas, se verificaron píxeles, interacciones, comparador y rendimiento de la actividad nativa; no se afirma compatibilidad externa completa ni una mejora universal de memoria.",
    "sourceRevision": "2362a7605e88aeafef2280b04dc6f931aa3fc829",
    "migrationRunId": 53243388248
  },
  {
    "feed": {
      "schema": 2,
      "package": "dev.aurora.browser",
      "versionCode": 11,
      "versionName": "0.1.10",
      "size": 4815100,
      "sha256": "86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661",
      "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
      "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-11.apk"
    },
    "notes": "Corrige la activación de casillas por imágenes y etiquetas HTML, el teclado Space, el ancho de cuadrículas CSS, el desplazamiento y el envío de formularios HTML ordinarios. Incluye optimizaciones compartidas de memoria y consultas de medios. En pruebas controladas de la actividad nativa se verificaron imágenes, cuadrícula, desplazamiento, envío GET y actualización firmada desde 0.1.9. No se afirma compatibilidad completa ni verificación de sitios externos.",
    "sourceRevision": "d94a5a820694c4a92b7f176314f45f8746aef09a",
    "migrationRunId": 53251448984
  }
].map(r=>Object.freeze({...r,feed:Object.freeze(r.feed)})));
