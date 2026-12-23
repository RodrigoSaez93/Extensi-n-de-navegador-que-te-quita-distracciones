const els = {
  main: document.getElementById('popup-main'),
  statusPill: document.getElementById('status-pill'),
  statusPillText: document.getElementById('status-pill-text'),
  todayDate: document.getElementById('today-date'),
  attemptsToday: document.getElementById('attempts-today'),
  todayNote: document.getElementById('today-note'),
  graceBanner: document.getElementById('grace-banner'),
  graceCountdown: document.getElementById('grace-countdown'),
  chart: document.getElementById('chart'),
  weekTotal: document.getElementById('week-total'),
  weekTotalUnit: document.getElementById('week-total-unit'),
  weekRange: document.getElementById('week-range'),
  weekGraces: document.getElementById('week-graces'),
  weekGracesUnit: document.getElementById('week-graces-unit'),
  topCard: document.getElementById('top-card'),
  topList: document.getElementById('top-list'),
  emptyNote: document.getElementById('empty-note'),
  errorNote: document.getElementById('error-note'),
  retryButton: document.getElementById('retry-button'),
};

let state = null;
let requestSeq = 0;
let expiryRequested = false;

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

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatDateLabel(timestamp) {
  const text = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(timestamp));
  return capitalize(text.replace(/\./g, ''));
}

function formatWeekRange(days) {
  if (!Array.isArray(days) || days.length === 0) return '';
  const first = days[0];
  const last = days[days.length - 1];
  const formatter = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
  const start = formatter.format(new Date(first.dateMs)).replace(/\./g, '');
  const end = formatter.format(new Date(last.dateMs)).replace(/\./g, '');
  if (first.monthIndex === last.monthIndex) {
    return `${first.dayOfMonth}–${end}`;
  }
  return `${start} – ${end}`;
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm;
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderChart(week) {
  els.chart.replaceChildren();

  const ariaParts = week.days.map(
    (day) =>
      `${day.weekdayLong} ${day.dayOfMonth}: ${day.total} ${plural(day.total, 'intento', 'intentos')}`,
  );
  els.chart.setAttribute(
    'aria-label',
    `Intentos por día en los últimos 7 días. ${ariaParts.join('; ')}.`,
  );

  for (const day of week.days) {
    const column = createElement('div', 'chart-col');
    column.classList.toggle('is-today', day.isToday);
    column.classList.toggle('is-zero', day.total === 0);
    column.title = `${capitalize(day.weekdayLong)} ${day.dayOfMonth}: ${day.total} ${plural(
      day.total,
      'intento',
      'intentos',
    )}`;

    const track = createElement('div', 'chart-track');
    const value = createElement('span', 'chart-value', String(day.total));
    const bar = createElement('div', 'chart-bar');
    const fraction = week.max > 0 ? day.total / week.max : 0;
    bar.style.setProperty('--h', String(fraction));
    track.append(value, bar);

    const label = createElement('span', 'chart-day', day.isToday ? 'Hoy' : day.weekdayLabel);
    column.append(track, label);
    els.chart.append(column);
  }
}

function renderTopDomains(week) {
  els.topList.replaceChildren();
  const top = week.topDomains.slice(0, 3);
  els.topCard.hidden = top.length === 0;
  if (top.length === 0) return;

  const maxCount = Math.max(...top.map((item) => item.count), 1);
  for (const item of top) {
    const li = createElement('li', 'top-item');
    const head = createElement('div', 'top-item-head');
    head.append(
      createElement('span', 'top-domain', item.domain),
      createElement('span', 'top-count', String(item.count)),
    );
    const track = createElement('div', 'top-track');
    const bar = createElement('span', 'top-bar');
    bar.style.width = `${Math.max(6, Math.round((item.count / maxCount) * 100))}%`;
    track.append(bar);
    li.append(head, track);
    els.topList.append(li);
  }
}

function updateGraceCountdown() {
  if (!state?.grace?.active) return;
  const remaining = state.grace.activeUntil - Date.now();
  if (remaining <= 0) {
    els.graceCountdown.textContent = '0:00';
    if (!expiryRequested) {
      expiryRequested = true;
      refreshState({ silent: true }).finally(() => {
        expiryRequested = false;
      });
    }
    return;
  }
  els.graceCountdown.textContent = formatClock(remaining);
}

function render() {
  if (!state) return;
  const { counts, grace, stats } = state;

  els.main.dataset.error = 'false';
  els.errorNote.hidden = true;

  els.todayDate.textContent = formatDateLabel(state.now);
  els.attemptsToday.textContent = String(stats.attemptsToday);

  let pillTone = '';
  let pillText = 'Sin bloqueos';
  let note = 'Añade tu primer sitio para empezar.';

  if (grace.active) {
    pillTone = 'status-pill--grace';
    pillText = 'Gracia activa';
    note = `Los bloqueos vuelven a las ${formatTime(grace.activeUntil)}.`;
  } else if (counts.blockingNow > 0) {
    pillTone = 'status-pill--active';
    pillText = 'Protección activa';
    note = `${counts.blockingNow} ${plural(counts.blockingNow, 'sitio bloqueando', 'sitios bloqueando')} ahora.`;
  } else if (counts.enabled > 0) {
    pillTone = '';
    pillText = 'Fuera de horario';
    note = 'Ningún sitio coincide con tu horario ahora mismo.';
  } else if (counts.total > 0) {
    pillTone = '';
    pillText = 'Todo en pausa';
    note = 'Tienes todos tus bloqueos pausados.';
  }

  els.statusPill.className = `status-pill ${pillTone}`.trim();
  els.statusPillText.textContent = pillText;
  els.todayNote.textContent = note;

  els.graceBanner.hidden = !grace.active;
  if (grace.active) updateGraceCountdown();

  const week = stats.week;
  els.weekTotal.textContent = String(week.total);
  els.weekTotalUnit.textContent = plural(week.total, 'intento', 'intentos');
  els.weekGraces.textContent = String(week.graces);
  els.weekGracesUnit.textContent = plural(week.graces, 'uso de gracia', 'usos de gracia');
  els.weekRange.textContent = formatWeekRange(week.days);

  renderChart(week);
  renderTopDomains(week);
  els.emptyNote.hidden = counts.total !== 0;
}

function showError() {
  els.main.dataset.error = 'true';
  els.errorNote.hidden = false;
  els.emptyNote.hidden = true;
}

async function refreshState({ silent = false } = {}) {
  const seq = ++requestSeq;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (!response || !response.ok) {
      throw new Error(response?.error || 'No se pudo obtener el estado.');
    }
    if (seq !== requestSeq) return false;
    state = response.state;
    render();
    return true;
  } catch (error) {
    if (seq !== requestSeq) return false;
    console.error('[Foco] Error al cargar el popup:', error);
    if (!silent || !state) showError();
    return false;
  }
}

els.retryButton.addEventListener('click', () => {
  els.errorNote.hidden = true;
  els.main.dataset.error = 'false';
  refreshState();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshState({ silent: true });
});

window.setInterval(updateGraceCountdown, 1000);
window.setInterval(() => refreshState({ silent: true }), 30000);

refreshState();
