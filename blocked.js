import { safeDomain, siteUrlForDomain } from './lib/domain.js';

const els = {
  card: document.getElementById('blocked-card'),
  loading: document.getElementById('loading-state'),
  content: document.getElementById('card-content'),
  eyebrow: document.getElementById('eyebrow'),
  headline: document.getElementById('headline'),
  lead: document.getElementById('lead'),
  scheduleChip: document.getElementById('schedule-chip'),
  scheduleChipText: document.getElementById('schedule-chip-text'),
  attemptsPanel: document.getElementById('attempts-panel'),
  attemptsTotal: document.getElementById('attempts-total'),
  attemptsSite: document.getElementById('attempts-site'),
  attemptsDomain: document.getElementById('attempts-domain'),
  gracePanel: document.getElementById('grace-panel'),
  graceTitle: document.getElementById('grace-title'),
  graceDescription: document.getElementById('grace-description'),
  graceDots: document.getElementById('grace-dots'),
  graceUsesText: document.getElementById('grace-uses-text'),
  graceButton: document.getElementById('grace-button'),
  graceButtonLabel: document.getElementById('grace-button-label'),
  status: document.getElementById('status-message'),
  backButton: document.getElementById('back-button'),
  continueButton: document.getElementById('continue-button'),
  primaryLink: document.getElementById('primary-link'),
  closeButton: document.getElementById('close-button'),
  settingsLink: document.getElementById('settings-link'),
};

const BLOCKED_GRACE_DESCRIPTION =
  'Si lo necesitas justo ahora, te dejo pasar un momento. Solo puedes usar esta salida dos veces al día.';
const ACTIVE_GRACE_DESCRIPTION =
  'Tienes cinco minutos para lo que necesites. Cuando termine, el bloqueo volverá automáticamente.';

const dots = Array.from(els.graceDots.children);
const queryDomain = new URLSearchParams(window.location.search).get('domain');
let domain = safeDomain(queryDomain);
let siteUrl = domain ? siteUrlForDomain(domain) : null;
let blockState = null;
let busy = false;
let tickTimer = null;
let redirectTimer = null;
let mode = 'loading';

function sendMessage(message) {
  return chrome.runtime.sendMessage(message);
}

function currentNavigationType() {
  const entry = performance.getEntriesByType('navigation')[0];
  return entry?.type ?? 'navigate';
}

function formatClock(msRemaining) {
  const totalSeconds = Math.ceil(Math.max(0, msRemaining) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatTime(timestamp) {
  return new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(timestamp),
  );
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatBlockEnd(timestamp) {
  const target = new Date(timestamp);
  const time = formatTime(timestamp);
  const now = new Date();
  const dayDiff = Math.round((startOfDay(target) - startOfDay(now)) / 86400000);

  if (dayDiff <= 0) return `hasta las ${time}`;
  if (dayDiff === 1) return `hasta mañana a las ${time}`;
  const dayName = new Intl.DateTimeFormat('es-ES', { weekday: 'long' }).format(target);
  return `hasta el ${dayName} a las ${time}`;
}

function setStatus(text, tone = 'normal') {
  els.status.textContent = text;
  els.status.classList.toggle('is-success', tone === 'success');
}

function stopTimers() {
  if (tickTimer !== null) {
    window.clearInterval(tickTimer);
    tickTimer = null;
  }
  if (redirectTimer !== null) {
    window.clearTimeout(redirectTimer);
    redirectTimer = null;
  }
}

function setLeadPlain(text) {
  els.lead.textContent = text;
}

function setLeadWithDomain(before, after) {
  const strong = document.createElement('strong');
  strong.textContent = domain;
  els.lead.replaceChildren(document.createTextNode(before), strong, document.createTextNode(after));
}

function setDots(remaining) {
  dots.forEach((dot, index) => {
    dot.classList.toggle('is-spent', index >= remaining);
  });
}

function showLoading() {
  stopTimers();
  els.loading.hidden = false;
  els.content.hidden = true;
  els.card.dataset.mode = 'loading';
}

function renderUnavailable(kind, { eyebrow, headline, lead }) {
  stopTimers();
  mode = kind;
  els.loading.hidden = true;
  els.content.hidden = false;
  els.card.dataset.mode = kind;
  els.eyebrow.textContent = eyebrow;
  els.headline.textContent = headline;
  setLeadPlain(lead);

  els.scheduleChip.hidden = true;
  els.attemptsPanel.hidden = true;
  els.gracePanel.hidden = true;
  setStatus('');

  els.backButton.hidden = false;
  els.closeButton.hidden = false;
  els.settingsLink.hidden = kind === 'invalid';
  els.primaryLink.hidden = kind !== 'invalid';
  els.primaryLink.textContent = 'Abrir mis horarios';
  els.continueButton.hidden = kind !== 'error';
  els.continueButton.textContent = 'Reintentar';
  document.title = 'Foco · Bloqueo por horario';
}

function renderBlockedState(state) {
  mode = 'blocked';
  els.card.dataset.mode = 'blocked';
  els.eyebrow.textContent = 'Sitio bloqueado';
  els.headline.textContent = 'Este sitio está en pausa.';
  setLeadWithDomain('Has llegado hasta ', ', pero ahora mismo está dentro de tu horario de bloqueo.');
  document.title = `${domain} está bloqueado · Foco`;

  if (state.blockedUntil) {
    els.scheduleChip.hidden = false;
    els.scheduleChipText.textContent = `Horario activo ${formatBlockEnd(state.blockedUntil)}`;
  } else if (state.activeWindow) {
    els.scheduleChip.hidden = false;
    els.scheduleChipText.textContent = `Horario activo hasta las ${state.activeWindow.end}`;
  } else {
    els.scheduleChip.hidden = true;
  }

  els.gracePanel.hidden = false;
  els.graceTitle.textContent = '5 minutos de gracia';
  els.graceDescription.textContent = BLOCKED_GRACE_DESCRIPTION;

  const remaining = state.grace.remainingToday;
  els.graceDots.hidden = false;
  setDots(remaining);
  els.graceUsesText.textContent =
    remaining === 2
      ? 'Te quedan 2 de 2 usos hoy'
      : remaining === 1
        ? 'Te queda 1 de 2 usos hoy'
        : 'Sin usos disponibles hasta mañana';

  els.graceButton.disabled = busy || remaining <= 0;
  els.graceButtonLabel.textContent = remaining > 0 ? '5 min de gracia' : 'Sin usos hoy';

  els.continueButton.hidden = true;
  els.primaryLink.hidden = true;
  els.backButton.hidden = false;
  els.closeButton.hidden = false;
  els.settingsLink.hidden = false;
}

function updateGraceCountdown() {
  if (!blockState?.known || !blockState.graceActive) return;
  const remainingMs = blockState.grace.activeUntil - Date.now();
  if (remainingMs <= 0) {
    stopTimers();
    els.graceUsesText.textContent = 'Gracia terminada';
    loadBlockState({ record: false });
    return;
  }
  els.graceUsesText.textContent = `Quedan ${formatClock(remainingMs)}`;
}

function renderGraceState(state) {
  mode = 'grace';
  els.card.dataset.mode = 'grace';
  els.eyebrow.textContent = 'Gracia activa';
  els.headline.textContent = 'Tienes unos minutos.';
  setLeadWithDomain(
    'Tu gracia de cinco minutos está activa. Cuando termine, ',
    ' volverá a bloquearse según tu horario.',
  );
  document.title = `Gracia activa · ${domain} · Foco`;

  els.scheduleChip.hidden = true;
  els.gracePanel.hidden = false;
  els.graceTitle.textContent = 'Gracia activa';
  els.graceDescription.textContent = ACTIVE_GRACE_DESCRIPTION;
  els.graceDots.hidden = true;
  els.graceButton.disabled = false;
  els.graceButtonLabel.textContent = 'Continuar al sitio';

  els.continueButton.hidden = true;
  els.primaryLink.hidden = true;
  els.backButton.hidden = false;
  els.closeButton.hidden = false;
  els.settingsLink.hidden = false;

  updateGraceCountdown();
  if (mode === 'grace' && tickTimer === null) {
    tickTimer = window.setInterval(updateGraceCountdown, 1000);
  }
}

function renderOpenState(state) {
  mode = 'open';
  els.card.dataset.mode = 'open';
  stopTimers();

  els.gracePanel.hidden = true;
  els.scheduleChip.hidden = true;
  els.primaryLink.hidden = true;
  els.primaryLink.textContent = 'Abrir mis horarios';
  els.backButton.hidden = false;
  els.closeButton.hidden = false;
  els.settingsLink.hidden = false;

  if (state.inSchedule && state.missingPermission) {
    els.eyebrow.textContent = 'Falta un permiso';
    els.headline.textContent = 'No puedo bloquear este sitio.';
    setLeadWithDomain(
      'Chrome ya no tiene permiso para acceder a ',
      ', así que el bloqueo no puede redirigirte. Vuelve a activarlo desde tus horarios.',
    );
    els.primaryLink.hidden = false;
    els.continueButton.hidden = true;
    document.title = `Falta permiso · ${domain} · Foco`;
    return;
  }

  els.eyebrow.textContent = 'Bloqueo finalizado';
  els.headline.textContent = 'Este sitio ya no está bloqueado.';
  setLeadWithDomain('Tu horario de bloqueo para ', ' ha terminado. Puedes continuar.');
  els.continueButton.hidden = false;
  els.continueButton.textContent = `Continuar a ${domain}`;
  document.title = `${domain} · Foco`;
}

function render() {
  if (!blockState) return;
  els.loading.hidden = true;
  els.content.hidden = false;
  setStatus('');

  if (!blockState.known) {
    renderUnavailable('invalid', {
      eyebrow: 'Enlace no válido',
      headline: 'No encuentro este bloqueo.',
      lead: 'El enlace no incluye un dominio válido o ese sitio ya no está en tu lista. Abre tus horarios para gestionar los sitios bloqueados.',
    });
    return;
  }

  domain = blockState.domain;
  siteUrl = siteUrlForDomain(domain);
  els.attemptsPanel.hidden = false;
  els.attemptsTotal.textContent = String(blockState.attemptsToday ?? 0);
  els.attemptsSite.textContent = String(blockState.attemptsTodayForDomain ?? 0);
  els.attemptsDomain.textContent = domain;

  stopTimers();
  if (blockState.graceActive) {
    renderGraceState(blockState);
  } else if (blockState.blocked) {
    renderBlockedState(blockState);
  } else {
    renderOpenState(blockState);
  }
}

async function loadBlockState({ record }) {
  if (!domain) {
    renderUnavailable('invalid', {
      eyebrow: 'Enlace no válido',
      headline: 'No encuentro este bloqueo.',
      lead: 'El enlace no incluye un dominio válido. Abre tus horarios para gestionar los sitios bloqueados.',
    });
    return;
  }

  try {
    const result = await sendMessage({
      type: 'BLOCK_PAGE_LOAD',
      domain,
      record: record === true,
    });
    if (!result || !result.ok) throw new Error('Respuesta no válida');
    blockState = result;
    render();
  } catch (error) {
    console.error('[Foco] No se pudo cargar el bloqueo:', error);
    renderUnavailable('error', {
      eyebrow: 'Algo no ha ido bien',
      headline: 'No he podido comprobar tu horario.',
      lead: 'Vuelve a intentarlo en unos segundos. Si sigue fallando, recarga esta página o abre tus horarios.',
    });
  }
}

function goToSite() {
  if (siteUrl) window.location.replace(siteUrl);
}

async function handleGraceClick() {
  if (busy || !blockState?.known) return;

  if (blockState.graceActive && blockState.grace.activeUntil > Date.now()) {
    goToSite();
    return;
  }

  busy = true;
  setStatus('');
  els.graceButton.disabled = true;
  els.graceButtonLabel.textContent = 'Activando…';

  try {
    const result = await sendMessage({ type: 'START_GRACE', domain });
    busy = false;

    if (result?.block) {
      blockState = result.block;
    }

    if (result?.ok) {
      render();
      setStatus(
        result.alreadyActive
          ? 'Tu gracia ya estaba activa. Abriendo el sitio…'
          : 'Gracia activada. Abriendo el sitio…',
        'success',
      );
      redirectTimer = window.setTimeout(goToSite, 750);
      return;
    }

    if (!blockState) {
      renderUnavailable('error', {
        eyebrow: 'Algo no ha ido bien',
        headline: 'No he podido activar la gracia.',
        lead: 'Vuelve a intentarlo en unos segundos.',
      });
      return;
    }

    render();
    if (result?.code === 'limit') {
      setStatus('Ya has agotado tus dos usos de gracia de hoy. Vuelve mañana.', 'error');
    } else if (result?.code === 'not_blocked') {
      setStatus('Este sitio ya no está bloqueado. Puedes continuar.', 'success');
    } else {
      setStatus(result?.error ?? 'No se pudo activar la gracia. Inténtalo de nuevo.', 'error');
    }
  } catch (error) {
    console.error('[Foco] No se pudo activar la gracia:', error);
    busy = false;
    if (blockState?.known && blockState.blocked) {
      render();
      setStatus('No se pudo activar la gracia. Inténtalo de nuevo.', 'error');
    }
  }
}

els.graceButton.addEventListener('click', handleGraceClick);

els.continueButton.addEventListener('click', () => {
  if (mode === 'open') {
    goToSite();
  } else if (mode === 'error') {
    showLoading();
    loadBlockState({ record: false });
  }
});

els.backButton.addEventListener('click', () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    setStatus('No hay una página anterior en el historial. Puedes abrir tus horarios o cerrar la pestaña.');
  }
});

els.closeButton.addEventListener('click', () => {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) {
      setStatus('Tu navegador no permite cerrar la pestaña desde aquí. Pulsa Ctrl+W (o ⌘W) para cerrarla.');
    }
  }, 250);
});

// La recarga de la página de bloqueo no cuenta como un intento nuevo.
// Si la página se abre incrustada en un iframe, tampoco se registra el intento.
function isTopLevelWindow() {
  try {
    return window.top === window;
  } catch {
    return false;
  }
}

const countsAsAttempt = currentNavigationType() === 'navigate' && isTopLevelWindow();
loadBlockState({ record: countsAsAttempt });
