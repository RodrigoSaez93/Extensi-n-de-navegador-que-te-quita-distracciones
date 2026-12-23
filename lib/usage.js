export const GRACE_DURATION_MINUTES = 5;
export const GRACE_DURATION_MS = GRACE_DURATION_MINUTES * 60 * 1000;
export const GRACE_MAX_PER_DAY = 2;
export const STATS_RETENTION_DAYS = 14;
export const STATS_WEEK_DAYS = 7;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

export const WEEKDAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const WEEKDAY_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Clave local YYYY-MM-DD (el día cambia a medianoche en la zona horaria del navegador). */
export function dateKeyLocal(value) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Estado de la gracia normalizado para `now`:
 * - Si había una gracia activa, se respeta aunque haya cruzado la medianoche.
 * - Si no está activa y el día guardado no es hoy, los usos vuelven a 0.
 */
export function normalizeGrace(grace, now) {
  const todayKey = dateKeyLocal(now);
  if (!grace || typeof grace !== 'object') {
    return { day: todayKey, used: 0, activeUntil: 0 };
  }

  const storedDay = typeof grace.day === 'string' && DATE_KEY_RE.test(grace.day) ? grace.day : todayKey;
  const rawUsed = Number.isFinite(grace.used) ? Math.trunc(grace.used) : 0;
  const used = Math.min(GRACE_MAX_PER_DAY, Math.max(0, rawUsed));
  const rawActiveUntil = Number.isFinite(grace.activeUntil) ? grace.activeUntil : 0;
  const activeUntil = rawActiveUntil > now ? rawActiveUntil : 0;

  if (activeUntil === 0 && storedDay !== todayKey) {
    return { day: todayKey, used: 0, activeUntil: 0 };
  }
  return { day: storedDay, used, activeUntil };
}

export function graceView(grace, now) {
  const normalized = normalizeGrace(grace, now);
  const todayKey = dateKeyLocal(now);
  const active = normalized.activeUntil > now;
  const usedToday = normalized.day === todayKey ? normalized.used : 0;
  return {
    day: normalized.day,
    active,
    activeUntil: active ? normalized.activeUntil : 0,
    msRemaining: active ? normalized.activeUntil - now : 0,
    usedToday,
    remainingToday: Math.max(0, GRACE_MAX_PER_DAY - usedToday),
    maxPerDay: GRACE_MAX_PER_DAY,
    durationMinutes: GRACE_DURATION_MINUTES,
  };
}

/**
 * Intenta iniciar una gracia. No consume usos si ya hay una activa.
 * Devuelve { ok, alreadyActive?, reason?, grace }.
 */
export function startGrace(grace, now) {
  const normalized = normalizeGrace(grace, now);
  if (normalized.activeUntil > now) {
    return { ok: true, alreadyActive: true, grace: normalized };
  }
  if (normalized.used >= GRACE_MAX_PER_DAY) {
    return { ok: false, alreadyActive: false, reason: 'limit', grace: normalized };
  }
  return {
    ok: true,
    alreadyActive: false,
    grace: {
      day: dateKeyLocal(now),
      used: normalized.used + 1,
      activeUntil: now + GRACE_DURATION_MS,
    },
  };
}

function emptyDay() {
  return { total: 0, domains: {}, graces: 0 };
}

function sanitizeDay(raw) {
  const day = emptyDay();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return day;

  if (raw.domains && typeof raw.domains === 'object' && !Array.isArray(raw.domains)) {
    for (const [domain, value] of Object.entries(raw.domains)) {
      if (!DOMAIN_RE.test(domain) || !Number.isFinite(value) || value <= 0) continue;
      const count = Math.trunc(value);
      if (count <= 0) continue;
      day.domains[domain] = count;
      day.total += count;
    }
  }
  if (Number.isFinite(raw.graces) && raw.graces > 0) {
    day.graces = Math.trunc(raw.graces);
  }
  return day;
}

/** Devuelve una copia saneada del mapa de estadísticas diarias. */
export function sanitizeStats(raw) {
  const stats = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return stats;
  for (const [key, value] of Object.entries(raw)) {
    if (DATE_KEY_RE.test(key)) {
      stats[key] = sanitizeDay(value);
    }
  }
  return stats;
}

/** Elimina los días anteriores a la ventana de retención. Muta y devuelve `stats`. */
export function pruneStats(stats, now, retentionDays = STATS_RETENTION_DAYS) {
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (Math.max(1, retentionDays) - 1));
  const cutoffKey = dateKeyLocal(cutoff);
  for (const key of Object.keys(stats)) {
    if (!DATE_KEY_RE.test(key) || key < cutoffKey) {
      delete stats[key];
    }
  }
  return stats;
}

/** Registra un intento de acceso bloqueado. Muta `stats` y devuelve el día afectado. */
export function recordAttempt(stats, domain, now) {
  const key = dateKeyLocal(now);
  if (!stats[key]) stats[key] = emptyDay();
  const day = stats[key];
  day.domains[domain] = (day.domains[domain] || 0) + 1;
  day.total += 1;
  return day;
}

/** Registra el inicio de una gracia. Muta `stats` y devuelve el día afectado. */
export function recordGraceUse(stats, now) {
  const key = dateKeyLocal(now);
  if (!stats[key]) stats[key] = emptyDay();
  const day = stats[key];
  day.graces += 1;
  return day;
}

/**
 * Construye la vista de los últimos `days` días (por defecto 7), del más antiguo a hoy.
 * Incluye totales, usos de gracia y dominios más bloqueados del periodo.
 */
export function buildWeeklyStats(stats, now, days = STATS_WEEK_DAYS) {
  const safeDays = Math.max(1, Math.min(31, Math.trunc(days) || STATS_WEEK_DAYS));
  const base = new Date(now);
  const baseYear = base.getFullYear();
  const baseMonth = base.getMonth();
  const baseDate = base.getDate();

  const resultDays = [];
  const domainTotals = new Map();
  let total = 0;
  let gracesTotal = 0;
  let max = 0;

  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    // Mediodía para evitar rarezas de cambio de hora al restar días.
    const date = new Date(baseYear, baseMonth, baseDate - offset, 12, 0, 0, 0);
    const key = dateKeyLocal(date);
    const day = stats[key] || emptyDay();
    const weekdayIndex = date.getDay();

    total += day.total;
    gracesTotal += day.graces;
    if (day.total > max) max = day.total;

    for (const [domain, count] of Object.entries(day.domains)) {
      domainTotals.set(domain, (domainTotals.get(domain) || 0) + count);
    }

    resultDays.push({
      key,
      total: day.total,
      graces: day.graces,
      isToday: offset === 0,
      weekdayIndex,
      weekdayLabel: WEEKDAY_SHORT[weekdayIndex],
      weekdayLong: WEEKDAY_LONG[weekdayIndex],
      dayOfMonth: date.getDate(),
      monthIndex: date.getMonth(),
      dateMs: date.getTime(),
    });
  }

  const topDomains = [...domainTotals.entries()]
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
    .slice(0, 5);

  return { days: resultDays, total, graces: gracesTotal, max, topDomains };
}
