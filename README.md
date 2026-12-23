# Foco — Bloqueo de sitios por horario

Extensión de navegador **Manifest V3** (Chromium: Chrome, Edge, Brave…) para bloquear sitios web por días y horas, con página de bloqueo propia, modo de **5 minutos de gracia** (dos veces al día) y **estadísticas semanales** en el popup.

Todo funciona en local: sin cuentas, sin servidores, sin analítica y sin código remoto. No hay paso de compilación ni dependencias para usarla.

| Popup | Página de bloqueo | Opciones |
| --- | --- | --- |
| ![Popup con el gráfico semanal](docs/popup.png) | ![Página de bloqueo con intentos y gracia](docs/bloqueo.png) | ![Página de opciones con dos bloqueos](docs/opciones.png) |

> Capturas de ejemplo tomadas en Chromium con datos de prueba.

## Funcionalidad

- **Lista de dominios con horarios por día de la semana.** Cada dominio tiene su propio horario: días activos, varios tramos por día y tramos que cruzan la medianoche (si la hora de fin es anterior a la de inicio, el bloqueo continúa al día siguiente). Los dominios incluyen todos sus subdominios.
- **Página de bloqueo propia (`blocked.html`).** Muestra el dominio, hasta cuándo sigue el bloqueo, los **intentos de hoy** en total y en ese sitio, y los usos de gracia disponibles.
- **Modo «5 minutos de gracia».** Un botón en la página de bloqueo levanta todos los bloqueos durante 5 minutos. Solo se puede iniciar **dos veces por día natural** (hora local); al agotar los usos el botón queda deshabilitado y el service worker también rechaza una tercera petición.
- **Estadísticas semanales en el popup.** Gráfico de barras de los últimos 7 días (incluido hoy), total de intentos, usos de gracia y los tres dominios más bloqueados del periodo.
- **Permisos por sitio y en el momento de añadir.** Al instalar no se pide acceso a ninguna web. Al añadir o reactivar un dominio, Chrome pide permiso solo para ese dominio; al pausarlo o eliminarlo se revoca.

## Instalación

Requisitos: un navegador basado en Chromium con Manifest V3 (probado en Chrome for Testing 161; `minimum_chrome_version` es 116).

1. Descarga o clona esta carpeta.
2. Abre `chrome://extensions` (en Edge, `edge://extensions`).
3. Activa **Modo de desarrollador**.
4. Pulsa **Cargar descomprimida** y selecciona la carpeta que contiene `manifest.json`.
5. Ancla el icono de Foco en la barra. Pulsa el icono para abrir el popup y **Configurar bloqueos** (o clic derecho sobre el icono → **Opciones**) para gestionar la lista.

## Uso

### Añadir un bloqueo

1. En la página de opciones escribe un dominio o pega una URL (por ejemplo `https://www.YouTube.com/watch?v=…`). Se normaliza a `youtube.com`: minúsculas, sin esquema, ruta, puerto ni prefijo `www.`.
2. Elige los días y los tramos horarios. El formulario parte de lunes a viernes de 09:00 a 17:00; puedes activar o desactivar cada día y añadir hasta 6 tramos por día con el botón `+`.
3. Pulsa **Añadir bloqueo**. Chrome muestra su diálogo de permisos para `*://*.<dominio>/*`. Si lo rechazas, el dominio no se guarda.

La lista muestra cada dominio con su estado:

- **Bloqueando ahora** · hasta qué hora.
- **Fuera de horario** · próximo bloqueo.
- **Pausado** · el interruptor está desactivado.
- **En pausa por gracia** · hay una gracia activa.
- **Falta permiso** · el permiso se revocó desde la configuración de Chrome; aparece un botón **Conceder permiso**.

Desde cada tarjeta se puede **editar el horario** (en línea, sin recargar), **pausar/reactivar** con el interruptor o **eliminar** con confirmación. Pausar o eliminar revoca el permiso de host; reactivar lo vuelve a pedir.

### Página de bloqueo y gracia

Cuando navegas a un dominio bloqueado dentro de su horario, la petición se redirige antes de salir a la red a `blocked.html?domain=<dominio>`, una página propia de la extensión.

- **Intentos hoy**: cada navegación nueva que acaba en la página de bloqueo suma un intento. Recargar la página de bloqueo o llegar a ella con atrás/adelante no suma.
- **5 min de gracia**: al pulsarlo se descuentan 5 minutos, se eliminan temporalmente las reglas de bloqueo y se vuelve al sitio. El botón indica los usos restantes (dos puntos) y se deshabilita al llegar a dos usos en el día.
- La gracia es **global** (pausa todos los bloqueos, no solo el sitio actual), dura **5 minutos exactos** desde el clic y no se acumula. Pedirla estando ya activa no gasta otro uso.
- Si una gracia empieza antes de medianoche, sigue activa hasta agotar sus 5 minutos; los dos usos se cuentan por el día en que se inicia cada una.
- Al terminar la gracia, una alarma de Chrome vuelve a aplicar los bloqueos aunque el service worker estuviera suspendido.
- La página también contempla los estados «ya no está bloqueado», «falta permiso» y enlace inválido.

### Popup

- **Intentos hoy** y estado de la protección (activa, fuera de horario, gracia activa…).
- **Últimos 7 días**: barras por día con el número de intentos; la barra de hoy va en naranja. Debajo, el rango de fechas y los usos de gracia de la semana.
- **Más bloqueados**: tres dominios con más intentos en esos 7 días.
- Si hay una gracia activa, aparece una franja con la cuenta atrás.

### Estadísticas y privacidad

- Los datos se guardan solo en `chrome.storage.local` de este navegador.
- Se almacena: lista de bloqueos y horarios, estado de la gracia (día, usos, fin) y contadores diarios por dominio (`total`, `domains`, `graces`).
- Los contadores diarios se **eliminan automáticamente a los 14 días**; el popup solo usa los últimos 7.
- Las estadísticas históricas de un dominio eliminado se conservan hasta que caducan, aunque el dominio y su permiso desaparezcan de la lista.
- La extensión no hace peticiones de red propias, no carga recursos remotos y no incluye analítica ni rastreadores.

## Permisos del manifest, uno a uno

`manifest.json` declara exactamente estos permisos:

| Clave del manifest | Qué es | Cuándo se concede | Para qué se usa |
| --- | --- | --- | --- |
| `permissions: ["storage"]` | Permiso | Al instalar | Guardar en local la lista de dominios con sus horarios, el estado de la gracia y las estadísticas diarias. Sin `storage` la configuración y los contadores se perderían. No se usa `storage.sync` ni se envía nada fuera. |
| `permissions: ["declarativeNetRequest"]` | Permiso | Al instalar | Crear y actualizar las reglas dinámicas que redirigen las navegaciones `main_frame` de los dominios bloqueados a `blocked.html`. Es la alternativa MV3 a `webRequest` bloqueante: las reglas las aplica el navegador, sin inyectar content scripts ni leer páginas. |
| `permissions: ["alarms"]` | Permiso | Al instalar | Despertar al service worker en el próximo inicio/fin de tramo y al vencer la gracia. Los temporizadores `setTimeout` no son fiables porque Chrome suspende el service worker; sin `alarms` los bloqueos podrían no activarse o no levantarse a tiempo. |
| `optional_host_permissions: ["*://*/*"]` | Permiso **opcional** de host | **No** al instalar. Se pide en tiempo de ejecución solo para `*://*.<dominio>/*` de cada dominio añadido o reactivado | Chrome exige permiso de host sobre la URL para las reglas DNR de tipo `redirect` (no basta `declarativeNetRequest`). El patrón amplio es solo la plantilla que Chrome obliga a declarar para poder pedir después orígenes concretos; el permiso que se concede es únicamente el del dominio elegido. Se revoca con `chrome.permissions.remove()` al pausar o eliminar el dominio. |
| `web_accessible_resources` (`blocked.html`, `matches: http/https`) | Declaración, no es un permiso | — | Chrome no permite que una regla DNR redirija a un recurso de la extensión que no sea «web accessible». Solo se expone `blocked.html` (el HTML de la página de bloqueo); su JS y su CSS se cargan desde el origen de la extensión y no se exponen. |

Otras claves del manifest que **no** son permisos: `manifest_version`, `name`, `short_name`, `version`, `description`, `minimum_chrome_version`, `icons`, `action` (icono y popup), `options_ui` (página de opciones), `background` (service worker de tipo módulo) y `web_accessible_resources`.

### Lo que deliberadamente NO se pide

- No hay `host_permissions` ni `<all_urls>` en la instalación: el acceso a webs solo existe para los dominios que la persona añade y mientras están activos.
- No se usan `tabs`, `webRequest`, `webNavigation`, `scripting`, `cookies`, `history`, `downloads`, `management`, `notifications` ni `declarativeNetRequestFeedback`.
- No hay content scripts ni código de terceros: todo el código es local y legible.

> Nota: `declarativeNetRequest` puede mostrar un aviso genérico de Chrome al instalar. Aunque la API esté presente, las reglas de redirección que usa Foco solo se aplican a peticiones sobre URLs para las que la extensión tiene permiso de host concedido.

## Cómo funciona por dentro

```text
manifest.json
background.js              Service worker: estado, reglas DNR, alarmas y mensajes
blocked.html / blocked.js  Página de bloqueo propia
popup.html / popup.js      Popup con resumen y gráfico semanal
options.html / options.js  Gestión de dominios y horarios
ui/schedule-editor.js      Editor reutilizable del horario semanal
lib/
  domain.js                Normalización de dominios y patrones de permiso
  schedule.js              Lógica pura de horarios (tramos, nocturnos, transiciones)
  usage.js                 Gracia, estadísticas diarias y resumen semanal
styles/                    base.css, blocked.css, popup.css, options.css
icons/                     Iconos PNG 16/32/48/128 y su SVG fuente
tests/                     Pruebas unitarias con node:test
docs/                      Capturas para este README
```

### Ciclo de vida de una regla

1. El service worker mantiene en `chrome.storage.local` la lista de bloqueos, la gracia y las estadísticas. Todas las escrituras pasan por una cola para que dos mensajes no se pisen.
2. `reconcile()` calcula el estado con la hora local actual:
   - Si hay una gracia activa (`grace.activeUntil > ahora`), **no** hay reglas de redirección.
   - Si no, por cada dominio habilitado, dentro de algún tramo y con permiso de host concedido, crea una regla dinámica DNR:
     ```json
     {
       "id": 1,
       "priority": 1,
       "action": {
         "type": "redirect",
         "redirect": { "extensionPath": "/blocked.html?domain=example.com" }
       },
       "condition": {
         "requestDomains": ["example.com"],
         "resourceTypes": ["main_frame"]
       }
     }
     ```
     `requestDomains` incluye el dominio y todos sus subdominios; `main_frame` limita el bloqueo a navegaciones principales.
   - Llama a `chrome.alarms.create("foco:reconcile", { when })` con el próximo límite de horario o el fin de la gracia, lo que ocurra antes.
3. `reconcile()` se ejecuta al instalar/arrancar, cuando cambia un permiso, cuando suena la alarma y antes de servir el estado a las páginas. Si las reglas ya son idénticas no se reescriben.
4. La página de bloqueo recibe el dominio por la query, pide `BLOCK_PAGE_LOAD` al service worker y este solo suma el intento si el dominio existe, está habilitado, está en horario, no hay gracia activa y tiene permiso. Además, solo cuenta si la página se cargó como navegación principal (no en un iframe) y no fue una recarga. Así, abrir `blocked.html` con un dominio inexistente o fuera de horario no suma intentos.
5. `START_GRACE` vuelve a validar en el service worker: dominio existente, bloqueo vigente y usos disponibles. Si ya hay una gracia activa no consume; si quedan 0 usos responde `limit`. Para iniciarla guarda `used + 1`, `activeUntil = ahora + 5 min`, suma una gracia a las estadísticas del día y ejecuta `reconcile()` (que retira las reglas) antes de responder.

### Decisiones y límites conocidos

- **Solo navegaciones principales.** No se bloquean iframes, `fetch`/XHR, imágenes ni otros recursos dentro de páginas de terceros. Es coherente con «bloquear sitios» sin pedir permisos para inspeccionar toda la actividad de la pestaña.
- **Pestañas ya abiertas.** Si un sitio ya estaba cargado antes de que empiece el tramo, no se cierra ni se recarga solo; el bloqueo actúa en la siguiente navegación o recarga.
- **Volver tras la gracia.** Se navega a `https://<dominio>/`, no a la URL profunda exacta que se intentaba abrir (las reglas DNR no llevan la URL original).
- **Modo 24 h.** Cada tramo debe tener inicio y fin distintos; `00:00–23:59` deja libre el último minuto del día. Para cubrir todo el día con exactitud puede usarse un tramo nocturno, por ejemplo `22:00–06:00` más otro diurno.
- **Zona horaria.** Los días cambian a medianoche local del navegador. Los cálculos usan `Date` local, por lo que respetan el horario de verano.
- **Reloj del sistema.** Como cualquier bloqueador local, se puede evitar desactivando la extensión o cambiando la hora del sistema; sirve para autocontrol, no como control parental inviolable.
- **Respaldos.** No hay importación/exportación ni sincronización entre dispositivos; los datos viven en el perfil de Chrome donde se instala.
- **Dominios concretos.** La normalización quita `www.` y trata lo demás como dominio base. Introducir `co.uk` bloquearía `*.co.uk`; hay que escribir el dominio completo (`ejemplo.co.uk`). No se admiten IPs, `localhost` ni dominios de una sola etiqueta.

## Pruebas

La lógica de horarios, dominios, gracia y estadísticas es independiente del navegador y se prueba con el runner integrado de Node (no requiere `npm install`):

```bash
npm test
```

Cubre, entre otras cosas:

- Normalización y rechazo de dominios/URLs, incluyendo IDN, IPs y esquemas no HTTP.
- Tramos normales, múltiples tramos, límites inicio/fin, tramos nocturnos, cálculos de próxima transición/próximo inicio y resumen legible agrupado por días.
- Límite de dos gracias por día, no consumir si ya está activa, reinicio al cambiar de día y gracia que cruza medianoche.
- Saneado, retención de 14 días, contadores por dominio y construcción del resumen de 7 días con totales y top de dominios.

Además se verificó en Chromium cargando la extensión desempaquetada: redirección DNR real con `extensionPath` y query, recuento de intentos, recarga sin doble conteo, dos gracias y rechazo de la tercera, flujo de petición de permiso desde la UI al añadir y reactivar, edición, pausado y eliminación de bloqueos, alarma que reconstruye reglas y revisión visual del popup y de las vistas móviles.

## Posibles ampliaciones

- Sincronizar la configuración entre dispositivos con `storage.sync` (hoy se evita a propósito para no ampliar permisos ni datos).
- Selector de «sitio actual» con `activeTab` para añadir dominios sin escribirlos.
- Exportar/importar la lista de bloqueos como JSON.
- Vista de estadísticas por mes o por dominio individual.
