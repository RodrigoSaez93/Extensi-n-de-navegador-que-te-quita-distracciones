import {
  formatScheduleSummary,
  getActiveBlockEnd,
  getActiveWindow,
  getNextBoundary,
  isBlockedAt,
  validateSchedule,
} from './lib/schedule.js';
import { normalizeDomain, originPatternForDomain } from './lib/domain.js';
import {
  GRACE_DURATION_MINUTES,
  GRACE_MAX_PER_DAY,
  STATS_RETENTION_DAYS,
  STATS_WEEK_DAYS,
  buildWeeklyStats,
  dateKeyLocal,
  graceView,
  normalizeGrace,
  pruneStats,
  recordAttempt,
  recordGraceUse,
  sanitizeStats,
  startGrace,
} from './lib/usage.js';

const STORAGE_KEYS = {
  blocklist: 'blocklist',
  grace: 'grace',
  stats: 'stats',
};

const ALARM_NAME = 'foco:reconcile';
const ALARM_SLACK_MS = 300;
const BLOCK_PAGE_PATH = '/blocked.html';

// Todas las escrituras pasan por esta cola para que dos mensajes no se pisen.
let taskQueue = Promise.resolve();

function enqueue(task) {
  const run = taskQueue.then(task, task);
  taskQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sanitizeBlocklist(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  const seenDomains = new Set();
  const seenIds = new Set();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id !== 'string' || !item.id || seenIds.has(item.id)) continue;
    let domain;
    try {
      domain = normalizeDomain(item.domain);
    } catch {
      continue;
    }
    if (seenDomains.has(domain)) continue;
    const validation = validateSchedule(item.schedule);
    if (!validation.ok) continue;

    seenIds.add(item.id);
    seenDomains.add(domain);
    result.push({
      id: item.id,
      domain,
      enabled: item.enabled !== false,
      schedule: validation.schedule,
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
    });
  }

  return result;
}

async function loadState(now) {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.blocklist,
    STORAGE_KEYS.grace,
    STORAGE_KEYS.stats,
  ]);

  const blocklist = sanitizeBlocklist(data[STORAGE_KEYS.blocklist]);
  const grace = normalizeGrace(data[STORAGE_KEYS.grace], now);
  const stats = pruneStats(sanitizeStats(data[STORAGE_KEYS.stats]), now);

  const dirty = {
    blocklist: JSON.stringify(blocklist) !== JSON.stringify(data[STORAGE_KEYS.blocklist]),
    grace: JSON.stringify(grace) !== JSON.stringify(data[STORAGE_KEYS.grace]),
    stats: JSON.stringify(stats) !== JSON.stringify(data[STORAGE_KEYS.stats]),
  };

  return { state: { blocklist, grace, stats }, dirty };
}

async function persist(state, dirty) {
  const payload = {};
  if (dirty.blocklist) payload[STORAGE_KEYS.blocklist] = state.blocklist;
  if (dirty.grace) payload[STORAGE_KEYS.grace] = state.grace;
  if (dirty.stats) payload[STORAGE_KEYS.stats] = state.stats;
  if (Object.keys(payload).length > 0) {
    await chrome.storage.local.set(payload);
  }
}

async function hasHostPermission(domain) {
  try {
    return await chrome.permissions.contains({ origins: [originPatternForDomain(domain)] });
  } catch {
    return false;
  }
}

function buildRule(entry, id) {
  return {
    id,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        // Chromium resuelve esta ruta contra la URL de la extensión y conserva la query.
        extensionPath: `${BLOCK_PAGE_PATH}?domain=${encodeURIComponent(entry.domain)}`,
      },
    },
    condition: {
      requestDomains: [entry.domain],
      resourceTypes: ['main_frame'],
    },
  };
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

async function syncRules(desiredRules) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const normalizedExisting = existing.map((rule) => ({
    id: rule.id,
    priority: rule.priority ?? 1,
    action: rule.action,
    condition: rule.condition,
  }));

  // Las claves pueden volver en otro orden desde la API; comparamos de forma estable.
  if (stableStringify(normalizedExisting) === stableStringify(desiredRules)) {
    return;
  }

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: desiredRules,
  });
}

async function scheduleNextTick(state, now, graceActive) {
  let wakeAt = null;

  for (const entry of state.blocklist) {
    if (!entry.enabled) continue;
    const boundary = getNextBoundary(entry.schedule, new Date(now));
    if (boundary !== null && (wakeAt === null || boundary < wakeAt)) {
      wakeAt = boundary;
    }
  }

  if (graceActive) {
    const graceEnd = state.grace.activeUntil;
    if (wakeAt === null || graceEnd < wakeAt) wakeAt = graceEnd;
  }

  await chrome.alarms.clear(ALARM_NAME);
  if (wakeAt !== null) {
    await chrome.alarms.create(ALARM_NAME, { when: wakeAt + ALARM_SLACK_MS });
  }
}

/**
 * Deja las reglas DNR y la alarma en sintonía con el reloj:
 * - Durante una gracia activa no hay reglas de redirección.
 * - Solo se añaden reglas para dominios habilitados, en horario y con permiso.
 */
async function reconcileInner(now = Date.now()) {
  const { state, dirty } = await loadState(now);
  const graceActive = state.grace.activeUntil > now;
  const nowDate = new Date(now);
  const rules = [];

  if (!graceActive) {
    let nextRuleId = 1;
    for (const entry of state.blocklist) {
      if (!entry.enabled) continue;
      if (!isBlockedAt(entry.schedule, nowDate)) continue;
      if (!(await hasHostPermission(entry.domain))) continue;
      rules.push(buildRule(entry, nextRuleId));
      nextRuleId += 1;
    }
  }

  await syncRules(rules);
  await scheduleNextTick(state, now, graceActive);
  await persist(state, dirty);
  return state;
}

async function buildView(state, now) {
  const grace = graceView(state.grace, now);
  const nowDate = new Date(now);
  const todayKey = dateKeyLocal(nowDate);
  const today = state.stats[todayKey] || { total: 0, domains: {}, graces: 0 };

  const blocklist = [];
  for (const entry of state.blocklist) {
    const inSchedule = entry.enabled && isBlockedAt(entry.schedule, nowDate);
    const missingPermission = entry.enabled ? !(await hasHostPermission(entry.domain)) : false;
    blocklist.push({
      id: entry.id,
      domain: entry.domain,
      enabled: entry.enabled,
      schedule: entry.schedule,
      createdAt: entry.createdAt,
      inSchedule,
      blockingNow: inSchedule && !missingPermission && !grace.active,
      missingPermission,
      activeWindow: inSchedule ? getActiveWindow(entry.schedule, nowDate) : null,
      blockedUntil: inSchedule ? getActiveBlockEnd(entry.schedule, nowDate) : null,
    });
  }

  const week = buildWeeklyStats(state.stats, nowDate, STATS_WEEK_DAYS);

  return {
    now,
    grace,
    blocklist,
    counts: {
      total: blocklist.length,
      enabled: blocklist.filter((entry) => entry.enabled).length,
      blockingNow: blocklist.filter((entry) => entry.blockingNow).length,
      inSchedule: blocklist.filter((entry) => entry.inSchedule).length,
      paused: blocklist.filter((entry) => !entry.enabled).length,
      missingPermission: blocklist.filter((entry) => entry.missingPermission).length,
    },
    stats: {
      todayKey,
      attemptsToday: today.total,
      attemptsTodayByDomain: today.domains,
      gracesToday: today.graces,
      week,
    },
    constants: {
      graceMinutes: GRACE_DURATION_MINUTES,
      graceMaxPerDay: GRACE_MAX_PER_DAY,
      retentionDays: STATS_RETENTION_DAYS,
    },
  };
}

async function buildBlockView(state, domain, now, extra = {}) {
  const grace = graceView(state.grace, now);
  const nowDate = new Date(now);
  const todayKey = dateKeyLocal(nowDate);
  const today = state.stats[todayKey] || { total: 0, domains: {}, graces: 0 };
  const entry = state.blocklist.find((item) => item.domain === domain);

  if (!entry) {
    return {
      ok: true,
      known: false,
      domain,
      grace,
      attemptsToday: today.total,
      counted: false,
    };
  }

  const inSchedule = entry.enabled && isBlockedAt(entry.schedule, nowDate);
  const missingPermission = entry.enabled ? !(await hasHostPermission(domain)) : false;
  const blocked = inSchedule && !missingPermission && !grace.active;

  return {
    ok: true,
    known: true,
    domain,
    enabled: entry.enabled,
    blocked,
    inSchedule,
    missingPermission,
    graceActive: grace.active,
    grace,
    counted: extra.counted === true,
    attemptsToday: today.total,
    attemptsTodayForDomain: today.domains[domain] || 0,
    activeWindow: inSchedule ? getActiveWindow(entry.schedule, nowDate) : null,
    blockedUntil: inSchedule ? getActiveBlockEnd(entry.schedule, nowDate) : null,
    scheduleSummary: formatScheduleSummary(entry.schedule),
    canStartGrace: blocked && grace.remainingToday > 0,
  };
}

function parseDomainOrNull(value) {
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

async function handleGetState() {
  const now = Date.now();
  const state = await reconcileInner(now);
  return { ok: true, state: await buildView(state, now) };
}

async function handleBlockPageLoad(message) {
  return enqueue(async () => {
    const now = Date.now();
    const { state, dirty } = await loadState(now);
    const domain = parseDomainOrNull(message.domain);

    if (!domain) {
      await persist(state, dirty);
      return { ok: true, known: false, domain: null, attemptsToday: 0 };
    }

    let counted = false;
    if (message.record === true) {
      const entry = state.blocklist.find((item) => item.domain === domain);
      const canCount =
        entry &&
        entry.enabled &&
        state.grace.activeUntil <= now &&
        isBlockedAt(entry.schedule, new Date(now)) &&
        (await hasHostPermission(domain));

      if (canCount) {
        recordAttempt(state.stats, domain, now);
        pruneStats(state.stats, now);
        dirty.stats = true;
        counted = true;
      }
    }

    await persist(state, dirty);
    return buildBlockView(state, domain, now, { counted });
  });
}

async function handleStartGrace(message) {
  return enqueue(async () => {
    const now = Date.now();
    const { state, dirty } = await loadState(now);
    await persist(state, dirty);

    const domain = parseDomainOrNull(message.domain);
    if (!domain) {
      return {
        ok: false,
        code: 'unknown',
        error: 'No se encontró el bloqueo.',
        block: { ok: true, known: false, domain: null, attemptsToday: 0 },
      };
    }

    const entry = state.blocklist.find((item) => item.domain === domain);
    if (!entry) {
      const block = await buildBlockView(state, domain, now);
      return {
        ok: false,
        code: 'not_found',
        error: 'Este bloqueo ya no existe.',
        block,
      };
    }

    const inSchedule = entry.enabled && isBlockedAt(entry.schedule, new Date(now));
    if (!inSchedule || !(await hasHostPermission(domain))) {
      const block = await buildBlockView(state, domain, now);
      return {
        ok: false,
        code: 'not_blocked',
        error: 'Este sitio ya no está bloqueado.',
        block,
      };
    }

    const result = startGrace(state.grace, now);
    if (!result.ok) {
      const block = await buildBlockView(state, domain, now);
      return {
        ok: false,
        code: 'limit',
        error: 'Ya has agotado tus dos usos de gracia de hoy.',
        grace: block.grace,
        block,
      };
    }

    if (!result.alreadyActive) {
      state.grace = result.grace;
      recordGraceUse(state.stats, now);
      pruneStats(state.stats, now);
      await persist(state, { grace: true, stats: true });
    }

    const fresh = await reconcileInner(now);
    const block = await buildBlockView(fresh, domain, now);
    return {
      ok: true,
      alreadyActive: result.alreadyActive,
      grace: block.grace,
      block,
      state: await buildView(fresh, now),
    };
  });
}

async function handleAddDomain(message) {
  return enqueue(async () => {
    const now = Date.now();
    const domain = parseDomainOrNull(message.domain);
    if (!domain) {
      return { ok: false, code: 'invalid_domain', error: 'El dominio no es válido.' };
    }

    const validation = validateSchedule(message.schedule);
    if (!validation.ok) {
      return { ok: false, code: 'invalid_schedule', error: validation.error };
    }

    const { state, dirty } = await loadState(now);
    await persist(state, dirty);

    if (state.blocklist.some((entry) => entry.domain === domain)) {
      return { ok: false, code: 'duplicate', error: `Ya tienes un bloqueo para ${domain}.` };
    }
    if (!(await hasHostPermission(domain))) {
      return {
        ok: false,
        code: 'permission',
        error: `Falta el permiso del navegador para ${domain}.`,
      };
    }

    const entry = {
      id: crypto.randomUUID(),
      domain,
      enabled: true,
      schedule: validation.schedule,
      createdAt: now,
    };
    state.blocklist.push(entry);
    await chrome.storage.local.set({ [STORAGE_KEYS.blocklist]: state.blocklist });

    const fresh = await reconcileInner(now);
    return { ok: true, addedId: entry.id, state: await buildView(fresh, now) };
  });
}

async function handleUpdateSchedule(message) {
  return enqueue(async () => {
    const now = Date.now();
    const validation = validateSchedule(message.schedule);
    if (!validation.ok) {
      return { ok: false, code: 'invalid_schedule', error: validation.error };
    }

    const { state, dirty } = await loadState(now);
    await persist(state, dirty);

    const entry = state.blocklist.find((item) => item.id === message.id);
    if (!entry) {
      return { ok: false, code: 'not_found', error: 'Ese bloqueo ya no existe.' };
    }

    entry.schedule = validation.schedule;
    await chrome.storage.local.set({ [STORAGE_KEYS.blocklist]: state.blocklist });

    const fresh = await reconcileInner(now);
    return { ok: true, state: await buildView(fresh, now) };
  });
}

async function handleSetEnabled(message) {
  return enqueue(async () => {
    const now = Date.now();
    const enabled = message.enabled === true;
    const { state, dirty } = await loadState(now);
    await persist(state, dirty);

    const entry = state.blocklist.find((item) => item.id === message.id);
    if (!entry) {
      return { ok: false, code: 'not_found', error: 'Ese bloqueo ya no existe.' };
    }

    if (entry.enabled === enabled) {
      const fresh = await reconcileInner(now);
      return { ok: true, state: await buildView(fresh, now) };
    }

    if (enabled && !(await hasHostPermission(entry.domain))) {
      return {
        ok: false,
        code: 'permission',
        error: `Falta el permiso del navegador para ${entry.domain}.`,
      };
    }

    entry.enabled = enabled;
    await chrome.storage.local.set({ [STORAGE_KEYS.blocklist]: state.blocklist });

    if (!enabled) {
      // Sin bloqueo activo no hay motivo para conservar acceso al sitio.
      try {
        await chrome.permissions.remove({ origins: [originPatternForDomain(entry.domain)] });
      } catch {
        // Si el navegador no permite revocarlo, el bloqueo sigue pausado igualmente.
      }
    }

    const fresh = await reconcileInner(now);
    return { ok: true, state: await buildView(fresh, now) };
  });
}

async function handleDeleteDomain(message) {
  return enqueue(async () => {
    const now = Date.now();
    const { state, dirty } = await loadState(now);
    await persist(state, dirty);

    const entry = state.blocklist.find((item) => item.id === message.id);
    if (!entry) {
      return { ok: false, code: 'not_found', error: 'Ese bloqueo ya no existe.' };
    }

    state.blocklist = state.blocklist.filter((item) => item.id !== message.id);
    await chrome.storage.local.set({ [STORAGE_KEYS.blocklist]: state.blocklist });

    try {
      await chrome.permissions.remove({ origins: [originPatternForDomain(entry.domain)] });
    } catch {
      // El bloqueo ya se eliminó; revocar el permiso es una limpieza adicional.
    }

    const fresh = await reconcileInner(now);
    return { ok: true, state: await buildView(fresh, now) };
  });
}

async function handleMessage(message) {
  if (!message || typeof message.type !== 'string') {
    return { ok: false, code: 'bad_request', error: 'Mensaje no válido.' };
  }

  switch (message.type) {
    case 'GET_STATE':
      return handleGetState();
    case 'BLOCK_PAGE_LOAD':
      return handleBlockPageLoad(message);
    case 'START_GRACE':
      return handleStartGrace(message);
    case 'ADD_DOMAIN':
      return handleAddDomain(message);
    case 'UPDATE_SCHEDULE':
      return handleUpdateSchedule(message);
    case 'SET_ENABLED':
      return handleSetEnabled(message);
    case 'DELETE_DOMAIN':
      return handleDeleteDomain(message);
    default:
      return { ok: false, code: 'unknown_message', error: 'Acción no reconocida.' };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((error) => {
      console.error('[Foco] Error al procesar el mensaje:', error);
      sendResponse({
        ok: false,
        code: 'internal',
        error: 'Algo ha fallado. Inténtalo de nuevo.',
      });
    });
  return true;
});

function reconcileFromEvent() {
  enqueue(() => reconcileInner(Date.now())).catch((error) => {
    console.error('[Foco] Error al sincronizar los bloqueos:', error);
  });
}

chrome.runtime.onInstalled.addListener(reconcileFromEvent);
chrome.runtime.onStartup.addListener(reconcileFromEvent);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) reconcileFromEvent();
});
chrome.permissions.onAdded.addListener(reconcileFromEvent);
chrome.permissions.onRemoved.addListener(reconcileFromEvent);
