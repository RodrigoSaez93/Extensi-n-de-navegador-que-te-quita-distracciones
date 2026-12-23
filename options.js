import { normalizeDomain, originPatternForDomain } from './lib/domain.js';
import {
  DAY_KEYS,
  DAY_LONG,
  createDefaultSchedule,
  formatScheduleSummary,
  getNextStart,
  validateSchedule,
} from './lib/schedule.js';
import { ScheduleEditor } from './ui/schedule-editor.js';

const ICONS = {
  clock:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2"/></svg>',
  edit:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.8 8.2 2.9 2.9"/></svg>',
  trash:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10 11v4.5M14 11v4.5"/></svg>',
  check:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  alert:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.2"/><circle cx="12" cy="16.4" r="0.9" fill="currentColor" stroke="none"/></svg>',
};

const els = {
  headerStatus: document.getElementById('header-status'),
  headerStatusText: document.getElementById('header-status-text'),

  statBlocking: document.getElementById('stat-blocking'),
  statBlockingSub: document.getElementById('stat-blocking-sub'),
  statAttempts: document.getElementById('stat-attempts'),
  statAttemptsSub: document.getElementById('stat-attempts-sub'),
  statGraces: document.getElementById('stat-graces'),
  statGracesSub: document.getElementById('stat-graces-sub'),

  globalGraceBanner: document.getElementById('global-grace-banner'),
  globalGraceCountdown: document.getElementById('global-grace-countdown'),

  addForm: document.getElementById('add-form'),
  domainInput: document.getElementById('domain-input'),
  domainError: document.getElementById('domain-error'),
  addError: document.getElementById('add-error'),
  addSubmit: document.getElementById('add-submit'),
  addScheduleEditor: document.getElementById('add-schedule-editor'),

  listSubtitle: document.getElementById('list-subtitle'),
  blocklist: document.getElementById('blocklist'),
  emptyState: document.getElementById('empty-state'),

  deleteDialog: document.getElementById('delete-dialog'),
  deleteDialogText: document.getElementById('delete-dialog-text'),
  toastRegion: document.getElementById('toast-region'),
};

let state = null;
let stateSeq = 0;
let addEditor = null;
let editEditor = null;
let editingId = null;
let pendingDeleteId = null;
let expiryRequested = false;

/* Utilidades */

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm;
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

function formatNextStart(timestamp, now) {
  const target = new Date(timestamp);
  const time = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(
    target,
  );
  const dayDiff = Math.round((startOfDay(target) - startOfDay(new Date(now))) / 86400000);

  if (dayDiff === 0) return `hoy a las ${time}`;
  if (dayDiff === 1) return `mañana a las ${time}`;
  const dayName = DAY_LONG[DAY_KEYS[(target.getDay() + 6) % 7]];
  return `el ${dayName} a las ${time}`;
}

function formatBlockEnd(timestamp, now) {
  const target = new Date(timestamp);
  const time = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(
    target,
  );
  const dayDiff = Math.round((startOfDay(target) - startOfDay(new Date(now))) / 86400000);

  if (dayDiff <= 0) return `Hasta las ${time}`;
  if (dayDiff === 1) return `Hasta mañana a las ${time}`;
  const dayName = DAY_LONG[DAY_KEYS[(target.getDay() + 6) % 7]];
  return `Hasta el ${dayName} a las ${time}`;
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response) throw new Error('Sin respuesta de la extensión.');
  return response;
}

function toast(message, tone = 'success') {
  const element = document.createElement('div');
  element.className = `toast toast--${tone}`;
  const icon = document.createElement('span');
  icon.innerHTML = tone === 'error' ? ICONS.alert : ICONS.check;
  const text = document.createElement('span');
  text.textContent = message;
  element.append(icon, text);
  els.toastRegion.append(element);

  window.setTimeout(() => {
    element.classList.add('is-leaving');
    element.addEventListener('animationend', () => element.remove(), { once: true });
    window.setTimeout(() => element.remove(), 450);
  }, 3800);
}

/* Errores del formulario */

function showDomainError(message) {
  els.domainError.textContent = message;
  els.domainError.hidden = false;
  els.domainInput.classList.add('has-error');
  els.domainInput.setAttribute('aria-invalid', 'true');
}

function clearDomainError() {
  els.domainError.hidden = true;
  els.domainError.textContent = '';
  els.domainInput.classList.remove('has-error');
  els.domainInput.removeAttribute('aria-invalid');
}

function showAddError(message) {
  els.addError.textContent = message;
  els.addError.hidden = false;
}

function clearAddError() {
  els.addError.hidden = true;
  els.addError.textContent = '';
}

function setAddBusy(busy) {
  els.addSubmit.disabled = busy;
  const label = els.addSubmit.querySelector('span');
  if (label) label.textContent = busy ? 'Añadiendo…' : 'Añadir bloqueo';
}

/* Estado y render */

function applyState(nextState) {
  stateSeq += 1;
  state = nextState;
  render();
}

function findCard(id) {
  return Array.from(els.blocklist.children).find((child) => child.dataset.id === id) ?? null;
}

function focusCardAction(id, action) {
  const card = findCard(id);
  const button = card?.querySelector(`button[data-action="${action}"]`);
  button?.focus();
}

function getCardStatus(entry, currentState) {
  if (!entry.enabled) {
    return {
      tone: 'paused',
      text: 'Pausado',
      detail: 'No se aplicará hasta que lo reactives.',
    };
  }
  if (entry.missingPermission) {
    return {
      tone: 'missing',
      text: 'Falta permiso',
      detail: 'Chrome ya no da acceso a este sitio.',
    };
  }
  if (entry.inSchedule && currentState.grace.active) {
    return {
      tone: 'grace',
      text: 'En pausa por gracia',
      detail: `Vuelve a las ${formatTime(currentState.grace.activeUntil)}.`,
    };
  }
  if (entry.inSchedule) {
    const detail = entry.blockedUntil
      ? formatBlockEnd(entry.blockedUntil, currentState.now)
      : '';
    return { tone: 'blocking', text: 'Bloqueando ahora', detail };
  }

  const nextStart = getNextStart(entry.schedule, new Date(currentState.now));
  return {
    tone: 'idle',
    text: 'Fuera de horario',
    detail: nextStart ? `Próximo bloqueo: ${formatNextStart(nextStart, currentState.now)}` : '',
  };
}

function renderHeader() {
  const { counts, grace } = state;
  let tone = 'idle';
  let text = 'Sin bloqueos activos';

  if (grace.active) {
    tone = 'grace';
    text = `Gracia activa · ${formatClock(grace.activeUntil - Date.now())}`;
  } else if (counts.blockingNow > 0) {
    tone = 'active';
    text = `Protegiendo ${counts.blockingNow} ${plural(counts.blockingNow, 'sitio', 'sitios')}`;
  } else if (counts.enabled > 0) {
    tone = 'idle';
    text = 'Fuera de horario';
  } else if (counts.total > 0) {
    tone = 'idle';
    text = 'Bloqueos en pausa';
  }

  els.headerStatus.dataset.tone = tone;
  els.headerStatusText.textContent = text;
}

function renderStats() {
  const { counts, grace, stats } = state;

  els.statBlocking.textContent = String(counts.blockingNow);
  if (grace.active) {
    els.statBlockingSub.textContent = 'en pausa por gracia';
  } else if (counts.total === 0) {
    els.statBlockingSub.textContent = 'sin sitios todavía';
  } else {
    els.statBlockingSub.textContent = `de ${counts.total} ${plural(counts.total, 'sitio', 'sitios')} en tu lista`;
  }

  els.statAttempts.textContent = String(stats.attemptsToday);
  els.statAttemptsSub.textContent =
    stats.attemptsToday === 0 ? 'sin intentos por ahora' : 'en lo que va de día';

  els.statGraces.textContent = `${grace.usedToday} / ${grace.maxPerDay}`;
  if (grace.remainingToday === 0) {
    els.statGracesSub.textContent = 'sin usos hasta mañana';
  } else if (grace.remainingToday === 1) {
    els.statGracesSub.textContent = 'queda 1 uso hoy';
  } else {
    els.statGracesSub.textContent = 'quedan 2 usos hoy';
  }
}

function renderGraceBanner() {
  const { grace } = state;
  els.globalGraceBanner.hidden = !grace.active;
  if (!grace.active) return;

  els.globalGraceCountdown.textContent = formatClock(grace.activeUntil - Date.now());
  const detail = els.globalGraceBanner.querySelector('.global-grace-copy span');
  if (detail) {
    detail.textContent = `Los bloqueos están en pausa y volverán solos a las ${formatTime(grace.activeUntil)}.`;
  }
}

function buildCard(entry) {
  const status = getCardStatus(entry, state);
  const card = document.createElement('article');
  card.className = 'block-card';
  card.dataset.id = entry.id;
  if (status.tone === 'blocking' || status.tone === 'grace') card.classList.add('is-blocking');
  if (status.tone === 'grace') card.classList.add('is-grace');
  if (status.tone === 'paused') card.classList.add('is-paused');
  if (status.tone === 'missing') card.classList.add('is-missing');

  const top = createElement('div', 'block-card-top');
  const identity = createElement('div', 'block-identity');
  const avatar = createElement('span', 'site-avatar', entry.domain.charAt(0));
  avatar.setAttribute('aria-hidden', 'true');

  const info = createElement('div', 'block-info');
  const title = createElement('h3', 'block-domain', entry.domain);
  const statusLine = createElement('p', 'block-status');
  const dot = createElement('span', 'status-dot');
  dot.setAttribute('aria-hidden', 'true');
  statusLine.append(dot, createElement('span', 'status-text', status.text));
  if (status.detail) {
    const separator = createElement('span', 'status-sep', '·');
    separator.setAttribute('aria-hidden', 'true');
    statusLine.append(separator, createElement('span', 'status-detail', status.detail));
  }
  info.append(title, statusLine);
  identity.append(avatar, info);

  const switchLabel = document.createElement('label');
  switchLabel.className = 'switch';
  switchLabel.title = entry.enabled ? 'Pausar bloqueo' : 'Activar bloqueo';
  const switchInput = document.createElement('input');
  switchInput.type = 'checkbox';
  switchInput.className = 'switch-input';
  switchInput.checked = entry.enabled;
  switchInput.setAttribute('role', 'switch');
  switchInput.setAttribute('aria-label', `Activar bloqueo para ${entry.domain}`);
  switchInput.dataset.action = 'toggle';
  switchInput.dataset.id = entry.id;
  switchInput.disabled = editingId === entry.id;
  const switchTrack = createElement('span', 'switch-track');
  switchTrack.append(createElement('span', 'switch-thumb'));
  switchLabel.append(switchInput, switchTrack);

  top.append(identity, switchLabel);

  const scheduleLine = createElement('div', 'block-schedule');
  scheduleLine.innerHTML = ICONS.clock;
  scheduleLine.append(createElement('span', '', formatScheduleSummary(entry.schedule)));

  card.append(top, scheduleLine);

  if (entry.enabled && entry.missingPermission) {
    const warning = createElement('div', 'perm-warning');
    warning.append(createElement('span', '', 'Chrome ya no permite acceder a este sitio.'));
    const grantButton = document.createElement('button');
    grantButton.type = 'button';
    grantButton.className = 'btn btn--primary btn--small';
    grantButton.dataset.action = 'grant';
    grantButton.dataset.id = entry.id;
    grantButton.textContent = 'Conceder permiso';
    grantButton.setAttribute('aria-label', `Conceder permiso para ${entry.domain}`);
    warning.append(grantButton);
    card.append(warning);
  }

  const actions = createElement('div', 'block-actions');
  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.className = 'link-btn';
  editButton.dataset.action = 'edit';
  editButton.dataset.id = entry.id;
  editButton.setAttribute('aria-label', `Editar horario de ${entry.domain}`);
  editButton.innerHTML = `${ICONS.edit}<span>Editar horario</span>`;

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'link-btn link-btn--danger';
  deleteButton.dataset.action = 'delete';
  deleteButton.dataset.id = entry.id;
  deleteButton.setAttribute('aria-label', `Eliminar bloqueo de ${entry.domain}`);
  deleteButton.innerHTML = `${ICONS.trash}<span>Eliminar</span>`;

  actions.append(editButton, deleteButton);
  card.append(actions);

  const editArea = createElement('div', 'edit-area');
  editArea.hidden = true;
  card.append(editArea);

  return card;
}

function mountEditArea(draftSchedule) {
  if (!editingId) return;
  const entry = state.blocklist.find((item) => item.id === editingId);
  const card = findCard(editingId);
  if (!entry || !card) {
    editingId = null;
    editEditor = null;
    return;
  }

  const area = card.querySelector('.edit-area');
  if (!area) return;

  card.querySelector('.block-schedule')?.setAttribute('hidden', '');
  card.querySelector('.block-actions')?.setAttribute('hidden', '');
  card.querySelector('.perm-warning')?.setAttribute('hidden', '');
  area.hidden = false;

  const heading = createElement('p', 'edit-title', `Editando el horario de ${entry.domain}`);
  const editorContainer = document.createElement('div');
  const errorText = createElement('p', 'error-text edit-error');
  errorText.hidden = true;

  const actions = createElement('div', 'edit-actions');
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'btn btn--ghost btn--small';
  cancelButton.dataset.action = 'cancel-edit';
  cancelButton.dataset.id = entry.id;
  cancelButton.textContent = 'Cancelar';

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'btn btn--primary btn--small';
  saveButton.dataset.action = 'save-edit';
  saveButton.dataset.id = entry.id;
  saveButton.textContent = 'Guardar horario';

  actions.append(cancelButton, saveButton);
  area.append(heading, editorContainer, errorText, actions);

  editEditor = new ScheduleEditor(editorContainer, {
    schedule: draftSchedule ?? entry.schedule,
    onChange: () => {
      errorText.hidden = true;
      editEditor?.clearErrors();
    },
  });
}

function renderList() {
  const entries = state.blocklist;
  els.listSubtitle.textContent =
    entries.length === 0
      ? 'Todavía no hay ningún sitio en la lista'
      : `${entries.length} ${plural(entries.length, 'sitio configurado', 'sitios configurados')}`;

  // Si hay una edición abierta, conservamos lo que se haya escrito aunque la lista se reconstruya.
  const draftSchedule = editingId && editEditor ? editEditor.getSchedule() : null;
  editEditor = null;

  els.emptyState.hidden = entries.length > 0;
  els.blocklist.replaceChildren();

  for (const entry of entries) {
    els.blocklist.append(buildCard(entry));
  }

  if (editingId) {
    mountEditArea(draftSchedule);
  }
}

function render({ preserveList = false } = {}) {
  if (!state) return;
  renderHeader();
  renderStats();
  renderGraceBanner();
  if (!preserveList) renderList();
}

async function refreshState({ silent = true } = {}) {
  const seq = ++stateSeq;
  try {
    const response = await send({ type: 'GET_STATE' });
    if (!response.ok) throw new Error(response.error || 'No se pudo obtener el estado.');
    if (seq !== stateSeq) return;

    state = response.state;
    const editingStillExists =
      editingId === null || state.blocklist.some((entry) => entry.id === editingId);
    if (!editingStillExists) {
      editingId = null;
      editEditor = null;
    }
    render({ preserveList: editingId !== null });
  } catch (error) {
    console.error('[Foco] Error al cargar los ajustes:', error);
    if (!state) {
      els.listSubtitle.textContent = 'No se pudieron cargar los datos. Recarga la página.';
      toast('No se pudieron cargar los datos. Recarga la página.', 'error');
    } else if (!silent) {
      toast('No se pudieron actualizar los datos.', 'error');
    }
  }
}

function updateCountdowns() {
  if (!state?.grace?.active) return;
  const remaining = state.grace.activeUntil - Date.now();

  if (remaining > 0) {
    const clock = formatClock(remaining);
    els.globalGraceCountdown.textContent = clock;
    if (els.headerStatus.dataset.tone === 'grace') {
      els.headerStatusText.textContent = `Gracia activa · ${clock}`;
    }
    return;
  }

  els.globalGraceCountdown.textContent = '0:00';
  if (!expiryRequested) {
    expiryRequested = true;
    refreshState({ silent: true }).finally(() => {
      expiryRequested = false;
    });
  }
}

/* Alta de dominios */

async function handleAddSubmit(event) {
  event.preventDefault();
  clearDomainError();
  clearAddError();
  addEditor.clearErrors();

  let domain;
  try {
    domain = normalizeDomain(els.domainInput.value);
  } catch (error) {
    showDomainError(error.message);
    els.domainInput.focus();
    return;
  }

  const schedule = addEditor.getSchedule();
  const validation = validateSchedule(schedule);
  if (!validation.ok) {
    showAddError(validation.error);
    addEditor.highlightInvalid();
    return;
  }

  if (state?.blocklist?.some((entry) => entry.domain === domain)) {
    showDomainError(`Ya tienes un bloqueo para ${domain}.`);
    els.domainInput.focus();
    return;
  }

  // permissions.request debe llamarse dentro del gesto de usuario, antes de cualquier await.
  let granted = false;
  try {
    granted = await chrome.permissions.request({ origins: [originPatternForDomain(domain)] });
  } catch (error) {
    console.error('[Foco] Error al solicitar el permiso:', error);
    showAddError('No se pudo pedir el permiso del sitio.');
    return;
  }

  if (!granted) {
    showAddError(
      `Sin permiso para ${domain}, así que no se ha añadido. Chrome lo necesita para redirigir el sitio a la página de bloqueo.`,
    );
    return;
  }

  setAddBusy(true);
  try {
    const response = await send({ type: 'ADD_DOMAIN', domain, schedule: validation.schedule });
    if (!response.ok) {
      if (response.code === 'duplicate' || response.code === 'invalid_domain') {
        showDomainError(response.error || 'No se pudo añadir el dominio.');
        els.domainInput.focus();
      } else {
        showAddError(response.error || 'No se pudo añadir el bloqueo.');
      }
      return;
    }

    applyState(response.state);
    els.domainInput.value = '';
    addEditor.setSchedule(createDefaultSchedule());
    clearDomainError();
    clearAddError();
    els.domainInput.focus();
    toast(`${domain} añadido.`);
  } catch (error) {
    console.error('[Foco] Error al añadir el dominio:', error);
    showAddError('No se pudo guardar el bloqueo. Inténtalo de nuevo.');
  } finally {
    setAddBusy(false);
  }
}

/* Acciones sobre la lista */

function startEdit(id) {
  editingId = id;
  editEditor = null;
  renderList();
  const card = findCard(id);
  const target =
    card?.querySelector('.edit-area .day-row:not(.is-off) .time-input:not(:disabled)') ??
    card?.querySelector('.edit-area .time-input:not(:disabled)');
  target?.focus();
  card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function cancelEdit(id) {
  editingId = null;
  editEditor = null;
  renderList();
  focusCardAction(id, 'edit');
}

async function saveEdit(id) {
  if (!editEditor) return;
  const card = findCard(id);
  const errorText = card?.querySelector('.edit-error');
  const saveButton = card?.querySelector('button[data-action="save-edit"]');

  const schedule = editEditor.getSchedule();
  const validation = validateSchedule(schedule);
  if (!validation.ok) {
    if (errorText) {
      errorText.textContent = validation.error;
      errorText.hidden = false;
    }
    editEditor.highlightInvalid();
    return;
  }

  if (saveButton) {
    saveButton.disabled = true;
    saveButton.textContent = 'Guardando…';
  }

  try {
    const response = await send({ type: 'UPDATE_SCHEDULE', id, schedule: validation.schedule });
    if (!response.ok) {
      if (errorText) {
        errorText.textContent = response.error || 'No se pudo guardar el horario.';
        errorText.hidden = false;
      }
      if (saveButton) {
        saveButton.disabled = false;
        saveButton.textContent = 'Guardar horario';
      }
      return;
    }

    editingId = null;
    editEditor = null;
    applyState(response.state);
    toast('Horario actualizado.');
    focusCardAction(id, 'edit');
  } catch (error) {
    console.error('[Foco] Error al guardar el horario:', error);
    if (errorText) {
      errorText.textContent = 'No se pudo guardar el horario. Inténtalo de nuevo.';
      errorText.hidden = false;
    }
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.textContent = 'Guardar horario';
    }
  }
}

async function handleToggle(id, enabled, input) {
  const entry = state?.blocklist.find((item) => item.id === id);
  if (!entry) return;

  input.disabled = true;

  if (enabled) {
    // Gesto de usuario: pedimos el permiso antes de cualquier await.
    let granted = false;
    try {
      granted = await chrome.permissions.request({
        origins: [originPatternForDomain(entry.domain)],
      });
    } catch (error) {
      console.error('[Foco] Error al solicitar el permiso:', error);
    }
    if (!granted) {
      input.checked = false;
      input.disabled = false;
      toast(`Sin permiso para ${entry.domain}. El bloqueo sigue pausado.`, 'error');
      return;
    }
  }

  try {
    const response = await send({ type: 'SET_ENABLED', id, enabled });
    if (!response.ok) {
      input.checked = !enabled;
      input.disabled = false;
      toast(response.error || 'No se pudo cambiar el estado del bloqueo.', 'error');
      return;
    }

    applyState(response.state);
    toast(enabled ? `${entry.domain} reactivado.` : `${entry.domain} en pausa.`);
    const nextInput = findCard(id)?.querySelector('.switch-input');
    nextInput?.focus();
  } catch (error) {
    console.error('[Foco] Error al cambiar el estado:', error);
    input.checked = !enabled;
    input.disabled = false;
    toast('No se pudo cambiar el estado del bloqueo. Inténtalo de nuevo.', 'error');
  }
}

async function handleGrantPermission(id, button) {
  const entry = state?.blocklist.find((item) => item.id === id);
  if (!entry) return;

  button.disabled = true;
  let granted = false;
  try {
    granted = await chrome.permissions.request({
      origins: [originPatternForDomain(entry.domain)],
    });
  } catch (error) {
    console.error('[Foco] Error al solicitar el permiso:', error);
  }

  if (!granted) {
    button.disabled = false;
    toast(`Sin permiso para ${entry.domain}. El bloqueo no se puede aplicar.`, 'error');
    return;
  }

  try {
    const response = await send({ type: 'SET_ENABLED', id, enabled: true });
    if (!response.ok) {
      button.disabled = false;
      toast(response.error || 'No se pudo reactivar el bloqueo.', 'error');
      return;
    }
    applyState(response.state);
    toast(`Permiso concedido. ${entry.domain} vuelve a estar activo.`);
    const nextInput = findCard(id)?.querySelector('.switch-input');
    nextInput?.focus();
  } catch (error) {
    console.error('[Foco] Error al reactivar el bloqueo:', error);
    button.disabled = false;
    toast('No se pudo reactivar el bloqueo. Inténtalo de nuevo.', 'error');
  }
}

function openDeleteDialog(id) {
  const entry = state?.blocklist.find((item) => item.id === id);
  if (!entry) return;
  pendingDeleteId = id;
  els.deleteDialog.returnValue = 'cancel';
  els.deleteDialogText.textContent = `Vas a eliminar el bloqueo de ${entry.domain}. Dejará de aplicarse su horario inmediatamente.`;
  els.deleteDialog.showModal();
}

async function handleDelete(id) {
  const entry = state?.blocklist.find((item) => item.id === id);
  if (!entry) return;

  try {
    const response = await send({ type: 'DELETE_DOMAIN', id });
    if (!response.ok) {
      toast(response.error || 'No se pudo eliminar el bloqueo.', 'error');
      return;
    }
    if (editingId === id) {
      editingId = null;
      editEditor = null;
    }
    applyState(response.state);
    toast(`${entry.domain} eliminado.`);
  } catch (error) {
    console.error('[Foco] Error al eliminar el bloqueo:', error);
    toast('No se pudo eliminar el bloqueo. Inténtalo de nuevo.', 'error');
  }
}

/* Eventos */

els.addForm.addEventListener('submit', handleAddSubmit);

els.domainInput.addEventListener('input', () => {
  clearDomainError();
  clearAddError();
});

els.blocklist.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || !els.blocklist.contains(button)) return;

  const { action, id } = button.dataset;
  if (!id) return;

  if (action === 'edit') {
    startEdit(id);
  } else if (action === 'cancel-edit') {
    cancelEdit(id);
  } else if (action === 'save-edit') {
    saveEdit(id);
  } else if (action === 'delete') {
    openDeleteDialog(id);
  } else if (action === 'grant') {
    handleGrantPermission(id, button);
  }
});

els.blocklist.addEventListener('change', (event) => {
  const input = event.target.closest('input[data-action="toggle"]');
  if (!input) return;
  handleToggle(input.dataset.id, input.checked, input);
});

els.deleteDialog.addEventListener('close', () => {
  const id = pendingDeleteId;
  const confirmed = els.deleteDialog.returnValue === 'confirm';
  pendingDeleteId = null;
  if (confirmed && id) handleDelete(id);
});

chrome.permissions.onAdded.addListener(() => {
  refreshState({ silent: true });
});
chrome.permissions.onRemoved.addListener(() => {
  refreshState({ silent: true });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshState({ silent: true });
});
window.addEventListener('focus', () => {
  refreshState({ silent: true });
});

window.setInterval(updateCountdowns, 1000);
window.setInterval(() => refreshState({ silent: true }), 30000);

/* Inicio */

addEditor = new ScheduleEditor(els.addScheduleEditor, {
  schedule: createDefaultSchedule(),
  onChange: () => {
    clearAddError();
    addEditor?.clearErrors();
  },
});

refreshState({ silent: false });
