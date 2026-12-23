import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GRACE_DURATION_MS,
  GRACE_MAX_PER_DAY,
  STATS_RETENTION_DAYS,
  buildWeeklyStats,
  dateKeyLocal,
  graceView,
  normalizeGrace,
  pruneStats,
  recordAttempt,
  recordGraceUse,
  sanitizeStats,
  startGrace,
} from '../lib/usage.js';

const NOW = new Date(2026, 11, 21, 10, 0, 0, 0).getTime(); // lunes 21 dic 2026, 10:00 local
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

test('dateKeyLocal usa la fecha local con ceros a la izquierda', () => {
  assert.equal(dateKeyLocal(new Date(2026, 11, 21, 23, 59)), '2026-12-21');
  assert.equal(dateKeyLocal(new Date(2027, 0, 5, 0, 0)), '2027-01-05');
  assert.equal(dateKeyLocal(NOW), '2026-12-21');
});

test('normalizeGrace reinicia los usos al cambiar de día si no hay gracia activa', () => {
  assert.deepEqual(normalizeGrace(undefined, NOW), { day: '2026-12-21', used: 0, activeUntil: 0 });

  assert.deepEqual(
    normalizeGrace({ day: '2026-12-20', used: 2, activeUntil: NOW - MINUTE }, NOW),
    { day: '2026-12-21', used: 0, activeUntil: 0 },
  );

  assert.deepEqual(
    normalizeGrace({ day: '2026-12-21', used: 2, activeUntil: NOW - MINUTE }, NOW),
    { day: '2026-12-21', used: 2, activeUntil: 0 },
  );
});

test('normalizeGrace mantiene una gracia activa aunque cruce la medianoche', () => {
  const justAfterMidnight = new Date(2026, 11, 22, 0, 1, 0, 0).getTime();
  const grace = { day: '2026-12-21', used: 1, activeUntil: justAfterMidnight + 2 * MINUTE };

  assert.deepEqual(normalizeGrace(grace, justAfterMidnight), grace);

  const later = new Date(2026, 11, 22, 0, 5, 0, 0).getTime();
  assert.deepEqual(normalizeGrace(grace, later), { day: '2026-12-22', used: 0, activeUntil: 0 });
});

test('normalizeGrace sanea valores corruptos', () => {
  assert.deepEqual(normalizeGrace({ day: 'ayer', used: 99, activeUntil: 'x' }, NOW), {
    day: '2026-12-21',
    used: 2,
    activeUntil: 0,
  });
  assert.deepEqual(normalizeGrace({ day: '2026-12-21', used: -5, activeUntil: null }, NOW), {
    day: '2026-12-21',
    used: 0,
    activeUntil: 0,
  });
});

test('graceView calcula usos restantes y tiempo restante', () => {
  const initial = graceView({ day: '2026-12-21', used: 1, activeUntil: 0 }, NOW);
  assert.deepEqual(initial, {
    day: '2026-12-21',
    active: false,
    activeUntil: 0,
    msRemaining: 0,
    usedToday: 1,
    remainingToday: 1,
    maxPerDay: GRACE_MAX_PER_DAY,
    durationMinutes: 5,
  });

  const active = graceView({ day: '2026-12-21', used: 2, activeUntil: NOW + 3 * MINUTE }, NOW);
  assert.equal(active.active, true);
  assert.equal(active.msRemaining, 3 * MINUTE);
  assert.equal(active.usedToday, 2);
  assert.equal(active.remainingToday, 0);
});

test('startGrace permite dos usos al día y bloquea el tercero', () => {
  const first = startGrace(undefined, NOW);
  assert.equal(first.ok, true);
  assert.equal(first.alreadyActive, false);
  assert.deepEqual(first.grace, {
    day: '2026-12-21',
    used: 1,
    activeUntil: NOW + GRACE_DURATION_MS,
  });

  const secondTime = NOW + 6 * MINUTE;
  const second = startGrace(first.grace, secondTime);
  assert.equal(second.ok, true);
  assert.equal(second.alreadyActive, false);
  assert.deepEqual(second.grace, {
    day: '2026-12-21',
    used: 2,
    activeUntil: secondTime + GRACE_DURATION_MS,
  });

  const third = startGrace(second.grace, secondTime + 6 * MINUTE);
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'limit');
  assert.equal(third.grace.used, 2);
});

test('startGrace no consume usos si ya hay una gracia activa', () => {
  const first = startGrace(undefined, NOW);
  const again = startGrace(first.grace, NOW + 2 * MINUTE);

  assert.equal(again.ok, true);
  assert.equal(again.alreadyActive, true);
  assert.deepEqual(again.grace, first.grace);
});

test('startGrace se reinicia al día siguiente', () => {
  const late = startGrace({ day: '2026-12-21', used: 2, activeUntil: 0 }, NOW);
  assert.equal(late.ok, false);

  const nextDay = new Date(2026, 11, 22, 0, 5, 0, 0).getTime();
  const fresh = startGrace({ day: '2026-12-21', used: 2, activeUntil: NOW + MINUTE }, nextDay);
  assert.equal(fresh.ok, true);
  assert.equal(fresh.grace.day, '2026-12-22');
  assert.equal(fresh.grace.used, 1);
});

test('una gracia que empieza antes de medianoche sigue activa después', () => {
  const start = new Date(2026, 11, 21, 23, 58, 0, 0).getTime();
  const first = startGrace({ day: '2026-12-21', used: 2, activeUntil: 0 }, start);
  // A las 23:58 ya se habían gastado 2 usos ese día, así que no se permite.
  assert.equal(first.ok, false);

  const allowed = startGrace({ day: '2026-12-21', used: 1, activeUntil: 0 }, start);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.grace.activeUntil, start + GRACE_DURATION_MS);

  const afterMidnight = new Date(2026, 11, 22, 0, 1, 0, 0).getTime();
  const view = graceView(allowed.grace, afterMidnight);
  assert.equal(view.active, true);
  assert.equal(view.usedToday, 0);
  assert.equal(view.remainingToday, 2);

  const stillActive = startGrace(allowed.grace, afterMidnight);
  assert.equal(stillActive.ok, true);
  assert.equal(stillActive.alreadyActive, true);

  const afterExpiry = new Date(2026, 11, 22, 0, 4, 0, 0).getTime();
  const next = startGrace(allowed.grace, afterExpiry);
  assert.equal(next.ok, true);
  assert.equal(next.alreadyActive, false);
  assert.equal(next.grace.day, '2026-12-22');
  assert.equal(next.grace.used, 1);
});

test('sanitizeStats normaliza días, dominios y gracia', () => {
  const stats = sanitizeStats({
    '2026-12-21': {
      total: 999,
      domains: { 'youtube.com': 3, 'instagram.com': 2, 'mal dominio': 8, 'cero.com': 0 },
      graces: 1,
    },
    '2026-12-20': { domains: { 'youtube.com': 1.9 }, graces: -3 },
    'no-es-fecha': { domains: { 'x.com': 5 } },
    '2026-12-19': null,
  });

  assert.deepEqual(Object.keys(stats).sort(), ['2026-12-19', '2026-12-20', '2026-12-21']);
  assert.deepEqual(stats['2026-12-21'], {
    total: 5,
    domains: { 'youtube.com': 3, 'instagram.com': 2 },
    graces: 1,
  });
  assert.deepEqual(stats['2026-12-20'], { total: 1, domains: { 'youtube.com': 1 }, graces: 0 });
  assert.deepEqual(stats['2026-12-19'], { total: 0, domains: {}, graces: 0 });
  assert.deepEqual(sanitizeStats(null), {});
  assert.deepEqual(sanitizeStats([]), {});
});

test('recordAttempt y recordGraceUse acumulan por día y dominio', () => {
  const stats = {};
  recordAttempt(stats, 'youtube.com', NOW);
  recordAttempt(stats, 'youtube.com', NOW + MINUTE);
  recordAttempt(stats, 'instagram.com', NOW + 2 * MINUTE);
  recordGraceUse(stats, NOW);

  assert.deepEqual(stats, {
    '2026-12-21': {
      total: 3,
      domains: { 'youtube.com': 2, 'instagram.com': 1 },
      graces: 1,
    },
  });
});

test('pruneStats conserva exactamente la ventana de retención', () => {
  const cutoffDay = NOW - (STATS_RETENTION_DAYS - 1) * DAY;
  const stats = sanitizeStats({
    '2026-12-06': { domains: { 'viejo.com': 1 } },
    '2026-12-07': { domains: { 'limite.com': 1 } },
    '2026-12-08': { domains: { 'youtube.com': 2 } },
    '2026-12-21': { domains: { 'youtube.com': 1 } },
  });

  assert.equal(dateKeyLocal(new Date(cutoffDay)), '2026-12-08');
  pruneStats(stats, NOW);
  assert.deepEqual(Object.keys(stats).sort(), ['2026-12-08', '2026-12-21']);
});

test('buildWeeklyStats devuelve 7 días del más antiguo a hoy con totales y top de dominios', () => {
  const stats = sanitizeStats({
    '2026-12-14': { domains: { 'fuera.com': 50 } },
    '2026-12-15': { domains: { 'youtube.com': 2 }, graces: 1 },
    '2026-12-17': { domains: { 'instagram.com': 4, 'youtube.com': 2 } },
    '2026-12-20': { domains: { 'x.com': 1 }, graces: 1 },
    '2026-12-21': { domains: { 'youtube.com': 3, 'instagram.com': 1 }, graces: 1 },
  });

  const week = buildWeeklyStats(stats, NOW, 7);

  assert.equal(week.days.length, 7);
  assert.deepEqual(week.days.map((day) => day.key), [
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
    '2026-12-21',
  ]);
  assert.deepEqual(week.days.map((day) => day.total), [2, 0, 6, 0, 0, 1, 4]);
  assert.deepEqual(week.days.map((day) => day.isToday), [false, false, false, false, false, false, true]);
  assert.deepEqual(week.days.map((day) => day.weekdayIndex), [2, 3, 4, 5, 6, 0, 1]);
  assert.equal(week.days[0].weekdayLabel, 'Mar');
  assert.equal(week.days[6].weekdayLabel, 'Lun');
  assert.equal(week.days[6].dayOfMonth, 21);
  assert.equal(week.total, 13);
  assert.equal(week.graces, 3);
  assert.equal(week.max, 6);
  assert.deepEqual(week.topDomains, [
    { domain: 'youtube.com', count: 7 },
    { domain: 'instagram.com', count: 5 },
    { domain: 'x.com', count: 1 },
  ]);
});

test('buildWeeklyStats funciona con estadísticas vacías y cruza cambio de año', () => {
  const empty = buildWeeklyStats({}, NOW);
  assert.equal(empty.days.length, 7);
  assert.equal(empty.total, 0);
  assert.equal(empty.graces, 0);
  assert.equal(empty.max, 0);
  assert.deepEqual(empty.topDomains, []);
  assert.ok(empty.days.every((day) => day.total === 0 && day.graces === 0));

  const newYear = new Date(2027, 0, 2, 9, 0, 0, 0).getTime();
  const week = buildWeeklyStats({}, newYear, 7);
  assert.deepEqual(week.days.map((day) => day.key), [
    '2026-12-27',
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ]);
  assert.equal(week.days[6].monthIndex, 0);
  assert.equal(week.days[6].isToday, true);
});

test('buildWeeklyStats limita el top de dominios a cinco', () => {
  const domains = {};
  for (let index = 1; index <= 7; index += 1) {
    domains[`sitio${index}.com`] = index;
  }
  const week = buildWeeklyStats(sanitizeStats({ '2026-12-21': { domains } }), NOW, 7);
  assert.equal(week.topDomains.length, 5);
  assert.deepEqual(week.topDomains.map((item) => item.domain), [
    'sitio7.com',
    'sitio6.com',
    'sitio5.com',
    'sitio4.com',
    'sitio3.com',
  ]);
});
