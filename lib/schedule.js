export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const DAY_SHORT = {
  mon: 'Lun',
  tue: 'Mar',
  wed: 'Mié',
  thu: 'Jue',
  fri: 'Vie',
  sat: 'Sáb',
  sun: 'Dom',
};

export const DAY_LONG = {
  mon: 'lunes',
  tue: 'martes',
  wed: 'miércoles',
  thu: 'jueves',
  fri: 'viernes',
  sat: 'sábado',
  sun: 'domingo',
};

export const MAX_WINDOWS_PER_DAY = 6;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function createEmptySchedule() {
  return {
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  };
}

/** Horario inicial del formulario: lunes a viernes de 09:00 a 17:00. */
export function createDefaultSchedule() {
  const schedule = createEmptySchedule();
  for (const key of ['mon', 'tue', 'wed', 'thu', 'fri']) {
    schedule[key] = [{ start: '09:00', end: '17:00' }];
  }
  return schedule;
}

export function isValidTime(value) {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function timeToMinutes(value) {
  const match = TIME_RE.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.trunc(totalMinutes)));
  const hours = String(Math.floor(clamped / 60)).padStart(2, '0');
  const minutes = String(clamped % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Valida y normaliza un horario semanal.
 * Estructura: { mon: [{ start: 'HH:MM', end: 'HH:MM' }], ..., sun: [...] }
 * Un tramo con fin <= inicio (por ejemplo 22:00 → 06:00) termina al día siguiente.
 */
export function validateSchedule(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, schedule: null, error: 'El horario no es válido.' };
  }

  const schedule = createEmptySchedule();
  let totalWindows = 0;

  for (const key of DAY_KEYS) {
    const rawWindows = input[key];
    if (rawWindows == null) continue;
    if (!Array.isArray(rawWindows)) {
      return { ok: false, schedule: null, error: 'El horario no es válido.' };
    }
    if (rawWindows.length > MAX_WINDOWS_PER_DAY) {
      return {
        ok: false,
        schedule: null,
        error: `Puedes añadir como máximo ${MAX_WINDOWS_PER_DAY} tramos por día.`,
      };
    }

    const seen = new Set();
    const windows = [];
    for (const rawWindow of rawWindows) {
      if (!rawWindow || typeof rawWindow !== 'object') {
        return { ok: false, schedule: null, error: 'El horario no es válido.' };
      }
      const { start, end } = rawWindow;
      if (!isValidTime(start) || !isValidTime(end)) {
        return {
          ok: false,
          schedule: null,
          error: 'Cada tramo necesita una hora de inicio y otra de fin válidas.',
        };
      }
      if (start === end) {
        return {
          ok: false,
          schedule: null,
          error: 'La hora de inicio y la de fin no pueden ser iguales.',
        };
      }
      const signature = `${start}-${end}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      windows.push({ start, end });
    }

    windows.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
    schedule[key] = windows;
    totalWindows += windows.length;
  }

  if (totalWindows === 0) {
    return {
      ok: false,
      schedule: null,
      error: 'Selecciona al menos un día y un tramo horario.',
    };
  }

  return { ok: true, schedule, error: null };
}

/** Índice de día con la semana empezando en lunes (0 = lunes … 6 = domingo). */
function mondayIndex(date) {
  return (date.getDay() + 6) % 7;
}

function minutesOfDay(date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60000;
}

/**
 * Devuelve el tramo activo en `date`, o null si no hay bloqueo.
 * El minuto de fin no está incluido: un tramo 09:00–17:00 bloquea hasta las 16:59:59.
 */
export function getActiveWindow(schedule, date) {
  if (!schedule || typeof schedule !== 'object') return null;

  const dayIndex = mondayIndex(date);
  const todayKey = DAY_KEYS[dayIndex];
  const yesterdayKey = DAY_KEYS[(dayIndex + 6) % 7];
  const nowMinutes = minutesOfDay(date);

  const todayWindows = Array.isArray(schedule[todayKey]) ? schedule[todayKey] : [];
  for (const window of todayWindows) {
    const start = timeToMinutes(window.start);
    const end = timeToMinutes(window.end);
    if (start === null || end === null || start === end) continue;
    if (start < end) {
      if (nowMinutes >= start && nowMinutes < end) {
        return { start: window.start, end: window.end, fromPreviousDay: false };
      }
    } else if (nowMinutes >= start) {
      // Tramo nocturno: la parte de esta noche.
      return { start: window.start, end: window.end, fromPreviousDay: false };
    }
  }

  const yesterdayWindows = Array.isArray(schedule[yesterdayKey]) ? schedule[yesterdayKey] : [];
  for (const window of yesterdayWindows) {
    const start = timeToMinutes(window.start);
    const end = timeToMinutes(window.end);
    if (start === null || end === null || start === end) continue;
    if (start > end && nowMinutes < end) {
      // Tramo nocturno que empezó ayer y termina hoy.
      return { start: window.start, end: window.end, fromPreviousDay: true };
    }
  }

  return null;
}

export function isBlockedAt(schedule, date) {
  return getActiveWindow(schedule, date) !== null;
}

/**
 * Si hay bloqueo en `fromDate`, devuelve el instante (ms) en que termina de forma continua.
 * Tiene en cuenta tramos solapados o pegados (09:00–12:00 y 12:00–17:00 terminan a las 17:00).
 */
export function getActiveBlockEnd(schedule, fromDate) {
  if (!isBlockedAt(schedule, fromDate)) return null;

  let cursor = fromDate;
  // Con 6 tramos por día y 7 días, 64 saltos cubren de sobra cualquier cadena de solapes.
  for (let step = 0; step < 64; step += 1) {
    const next = getNextBoundary(schedule, cursor);
    if (next === null) return null;
    if (!isBlockedAt(schedule, new Date(next))) return next;
    cursor = new Date(next);
  }
  return null;
}

function boundaryTimestamp(dayDate, hhmm, extraDays = 0) {
  const minutes = timeToMinutes(hhmm);
  if (minutes === null) return null;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const result = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), hours, mins, 0, 0);
  if (extraDays) result.setDate(result.getDate() + extraDays);
  return result.getTime();
}

function localDay(baseDate, offsetDays) {
  return new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays);
}

/**
 * Próximo instante (ms) en el que empieza o termina algún tramo del horario.
 * Recorre desde ayer (para terminar tramos nocturnos que acaban hoy) hasta 7 días más.
 */
export function getNextBoundary(schedule, fromDate) {
  if (!schedule || typeof schedule !== 'object') return null;
  const nowMs = fromDate.getTime();
  let best = null;

  for (let offset = -1; offset <= 7; offset += 1) {
    const dayDate = localDay(fromDate, offset);
    const windows = schedule[DAY_KEYS[mondayIndex(dayDate)]];
    if (!Array.isArray(windows)) continue;
    for (const window of windows) {
      const startMinutes = timeToMinutes(window.start);
      const endMinutes = timeToMinutes(window.end);
      if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) continue;

      const candidates = [
        boundaryTimestamp(dayDate, window.start, 0),
        boundaryTimestamp(dayDate, window.end, startMinutes > endMinutes ? 1 : 0),
      ];
      for (const candidate of candidates) {
        if (candidate !== null && candidate > nowMs && (best === null || candidate < best)) {
          best = candidate;
        }
      }
    }
  }

  return best;
}

/** Próximo instante (ms) en el que empieza un bloqueo (solo inicios de tramo). */
export function getNextStart(schedule, fromDate) {
  if (!schedule || typeof schedule !== 'object') return null;
  const nowMs = fromDate.getTime();
  let best = null;

  for (let offset = 0; offset <= 7; offset += 1) {
    const dayDate = localDay(fromDate, offset);
    const windows = schedule[DAY_KEYS[mondayIndex(dayDate)]];
    if (!Array.isArray(windows)) continue;
    for (const window of windows) {
      const startMinutes = timeToMinutes(window.start);
      const endMinutes = timeToMinutes(window.end);
      if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) continue;
      const candidate = boundaryTimestamp(dayDate, window.start, 0);
      if (candidate !== null && candidate > nowMs && (best === null || candidate < best)) {
        best = candidate;
      }
    }
  }

  return best;
}

/** Próximo cambio entre varios horarios (los de la lista de bloqueos). */
export function getNextTransition(schedules, fromDate) {
  let best = null;
  for (const schedule of schedules) {
    const candidate = getNextBoundary(schedule, fromDate);
    if (candidate !== null && (best === null || candidate < best)) {
      best = candidate;
    }
  }
  return best;
}

export function formatWindows(windows) {
  if (!Array.isArray(windows) || windows.length === 0) return '';
  return windows.map((window) => `${window.start}–${window.end}`).join(', ');
}

function formatDayRanges(dayIndexes) {
  const sorted = [...dayIndexes].sort((a, b) => a - b);
  const ranges = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index] === previous + 1) {
      previous = sorted[index];
    } else {
      ranges.push([start, previous]);
      start = sorted[index];
      previous = sorted[index];
    }
  }
  ranges.push([start, previous]);

  return ranges
    .map(([from, to]) => {
      const fromLabel = DAY_SHORT[DAY_KEYS[from]];
      if (from === to) return fromLabel;
      return `${fromLabel}–${DAY_SHORT[DAY_KEYS[to]]}`;
    })
    .join(', ');
}

/**
 * Resumen legible del horario, agrupando días con los mismos tramos:
 * "Lun–Vie 09:00–17:00 · Sáb 10:00–14:00".
 */
export function formatScheduleSummary(schedule) {
  if (!schedule || typeof schedule !== 'object') return 'Sin horario';

  const groups = new Map();
  DAY_KEYS.forEach((key, dayIndex) => {
    const rawWindows = Array.isArray(schedule[key]) ? schedule[key] : [];
    const windows = rawWindows.filter(
      (window) =>
        window &&
        isValidTime(window.start) &&
        isValidTime(window.end) &&
        window.start !== window.end,
    );
    if (windows.length === 0) return;
    const signature = windows.map((window) => `${window.start}-${window.end}`).join('|');
    if (!groups.has(signature)) {
      groups.set(signature, { windows, days: [] });
    }
    groups.get(signature).days.push(dayIndex);
  });

  if (groups.size === 0) return 'Sin horario';

  const parts = [];
  for (const group of groups.values()) {
    const dayLabel = group.days.length === 7 ? 'Todos los días' : formatDayRanges(group.days);
    parts.push(`${dayLabel} ${formatWindows(group.windows)}`);
  }
  return parts.join(' · ');
}
