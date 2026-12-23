import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DAY_KEYS,
  MAX_WINDOWS_PER_DAY,
  createDefaultSchedule,
  createEmptySchedule,
  formatScheduleSummary,
  getActiveBlockEnd,
  getActiveWindow,
  getNextBoundary,
  getNextStart,
  getNextTransition,
  isBlockedAt,
  validateSchedule,
} from '../lib/schedule.js';

const win = (start, end) => ({ start, end });

/** Lunes 21 de diciembre de 2026 + dayOffset, a la hora local indicada. */
function dateAt(dayOffset, hours = 0, minutes = 0, seconds = 0, ms = 0) {
  return new Date(2026, 11, 21 + dayOffset, hours, minutes, seconds, ms);
}

function scheduleWith(overrides) {
  return { ...createEmptySchedule(), ...overrides };
}

function weekdaySchedule(window = win('09:00', '17:00')) {
  const schedule = createEmptySchedule();
  for (const key of ['mon', 'tue', 'wed', 'thu', 'fri']) {
    schedule[key] = [window];
  }
  return schedule;
}

function dailySchedule(window) {
  const schedule = createEmptySchedule();
  for (const key of DAY_KEYS) schedule[key] = [window];
  return schedule;
}

test('createDefaultSchedule bloquea de lunes a viernes de 09:00 a 17:00', () => {
  const schedule = createDefaultSchedule();
  assert.deepEqual(
    validateSchedule(schedule),
    { ok: true, schedule, error: null },
  );
  assert.deepEqual(formatScheduleSummary(schedule), 'Lun–Vie 09:00–17:00');
});

test('validateSchedule normaliza, ordena y elimina duplicados', () => {
  const result = validateSchedule({
    mon: [win('14:00', '17:00'), win('09:00', '12:00'), win('09:00', '12:00')],
    tue: [win('22:00', '06:00')],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.schedule), DAY_KEYS);
  assert.deepEqual(result.schedule.mon, [win('09:00', '12:00'), win('14:00', '17:00')]);
  assert.deepEqual(result.schedule.tue, [win('22:00', '06:00')]);
  assert.deepEqual(result.schedule.wed, []);
});

test('validateSchedule rechaza horarios inválidos', () => {
  assert.equal(validateSchedule(null).ok, false);
  assert.equal(validateSchedule([]).ok, false);
  assert.equal(validateSchedule({ mon: '09:00-17:00' }).ok, false);
  assert.equal(validateSchedule({ mon: [win('09:00', '09:00')] }).ok, false);
  assert.equal(validateSchedule({ mon: [win('24:00', '02:00')] }).ok, false);
  assert.equal(validateSchedule({ mon: [win('9:00', '17:00')] }).ok, false);
  assert.equal(validateSchedule({ mon: [win('09:60', '17:00')] }).ok, false);
  assert.equal(validateSchedule({ mon: [win('', '17:00')] }).ok, false);
  assert.equal(validateSchedule({ mon: [null] }).ok, false);
  assert.equal(validateSchedule(createEmptySchedule()).ok, false);

  const tooMany = Array.from({ length: MAX_WINDOWS_PER_DAY + 1 }, (_, index) => ({
    start: `0${index}:00`,
    end: `0${index}:30`,
  }));
  assert.equal(validateSchedule({ mon: tooMany }).ok, false);
});

test('isBlockedAt respeta el inicio incluido y el fin excluido', () => {
  const schedule = scheduleWith({ mon: [win('09:00', '17:00')] });

  assert.equal(isBlockedAt(schedule, dateAt(0, 8, 59, 59, 999)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 9, 0, 0, 0)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 12, 30)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 16, 59, 59, 999)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 17, 0, 0, 0)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 18, 0)), false);
  assert.equal(isBlockedAt(schedule, dateAt(1, 12, 0)), false, 'el martes no está configurado');
});

test('isBlockedAt admite varios tramos en el mismo día', () => {
  const schedule = scheduleWith({ mon: [win('09:00', '12:00'), win('14:00', '17:00')] });

  assert.equal(isBlockedAt(schedule, dateAt(0, 9, 0)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 11, 59)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 12, 0)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 13, 59)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 14, 0)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 17, 0)), false);
});

test('los tramos nocturnos continúan al día siguiente', () => {
  const schedule = scheduleWith({ mon: [win('22:00', '06:00')] });

  assert.equal(isBlockedAt(schedule, dateAt(0, 21, 59, 59, 999)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 22, 0)), true);

  const tuesdayEarly = getActiveWindow(schedule, dateAt(1, 2, 30));
  assert.deepEqual(tuesdayEarly, { start: '22:00', end: '06:00', fromPreviousDay: true });
  assert.equal(isBlockedAt(schedule, dateAt(1, 5, 59, 59, 999)), true);
  assert.equal(isBlockedAt(schedule, dateAt(1, 6, 0)), false);
  assert.equal(isBlockedAt(schedule, dateAt(1, 22, 0)), false, 'el martes no tiene tramo propio');
  assert.equal(isBlockedAt(schedule, dateAt(2, 2, 0)), false, 'el miércoles ya no viene del lunes');
});

test('un tramo nocturno diario bloquea también la mañana del lunes', () => {
  const schedule = dailySchedule(win('22:00', '06:00'));

  // Lunes 21 a las 05:00 viene del domingo 20.
  const mondayEarly = getActiveWindow(schedule, dateAt(0, 5, 0));
  assert.deepEqual(mondayEarly, { start: '22:00', end: '06:00', fromPreviousDay: true });
  assert.equal(isBlockedAt(schedule, dateAt(0, 6, 0)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 21, 59)), false);
  assert.equal(isBlockedAt(schedule, dateAt(0, 22, 0)), true);
});

test('un tramo 00:00–23:59 deja libre el último minuto', () => {
  const schedule = scheduleWith({ mon: [win('00:00', '23:59')] });

  assert.equal(isBlockedAt(schedule, dateAt(0, 0, 0)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 23, 58, 59, 999)), true);
  assert.equal(isBlockedAt(schedule, dateAt(0, 23, 59, 0)), false);
});

test('getNextBoundary encuentra el próximo inicio o fin de tramo', () => {
  const schedule = weekdaySchedule();

  assert.equal(getNextBoundary(schedule, dateAt(0, 8, 0)), dateAt(0, 9, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(0, 10, 0)), dateAt(0, 17, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(0, 9, 0)), dateAt(0, 17, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(0, 17, 0)), dateAt(1, 9, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(0, 18, 0)), dateAt(1, 9, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(4, 18, 0)), dateAt(7, 9, 0).getTime(), 'viernes por la tarde → lunes');
  assert.equal(getNextBoundary(schedule, dateAt(5, 12, 0)), dateAt(7, 9, 0).getTime(), 'sábado → lunes');
  assert.equal(getNextBoundary(createEmptySchedule(), dateAt(0, 12, 0)), null);
});

test('getNextBoundary tiene en cuenta los tramos nocturnos que terminan hoy', () => {
  const daily = dailySchedule(win('22:00', '06:00'));

  assert.equal(getNextBoundary(daily, dateAt(1, 23, 0)), dateAt(2, 6, 0).getTime());
  assert.equal(getNextBoundary(daily, dateAt(2, 5, 0)), dateAt(2, 6, 0).getTime());
  assert.equal(getNextBoundary(daily, dateAt(2, 6, 0)), dateAt(2, 22, 0).getTime());
  assert.equal(getNextBoundary(daily, dateAt(2, 6, 0, 0, 1)), dateAt(2, 22, 0).getTime());

  const onlyMonday = scheduleWith({ mon: [win('22:00', '06:00')] });
  assert.equal(getNextBoundary(onlyMonday, dateAt(1, 5, 0)), dateAt(1, 6, 0).getTime());
  assert.equal(getNextBoundary(onlyMonday, dateAt(1, 6, 1)), dateAt(7, 22, 0).getTime());
});

test('getNextBoundary elige el tramo más cercano con varios tramos', () => {
  const schedule = scheduleWith({ mon: [win('09:00', '12:00'), win('14:00', '17:00')] });

  assert.equal(getNextBoundary(schedule, dateAt(0, 12, 30)), dateAt(0, 14, 0).getTime());
  assert.equal(getNextBoundary(schedule, dateAt(0, 17, 30)), dateAt(7, 9, 0).getTime());
});

test('getActiveBlockEnd tiene en cuenta tramos pegados, solapados y nocturnos', () => {
  const contiguous = scheduleWith({
    mon: [win('09:00', '12:00'), win('12:00', '17:00')],
  });
  assert.equal(getActiveBlockEnd(contiguous, dateAt(0, 10, 0)), dateAt(0, 17, 0).getTime());
  assert.equal(getActiveBlockEnd(contiguous, dateAt(0, 13, 0)), dateAt(0, 17, 0).getTime());
  assert.equal(getActiveBlockEnd(contiguous, dateAt(0, 18, 0)), null);

  const overlapping = scheduleWith({
    mon: [win('09:00', '17:00'), win('16:00', '20:00')],
  });
  assert.equal(getActiveBlockEnd(overlapping, dateAt(0, 10, 0)), dateAt(0, 20, 0).getTime());

  const overnight = scheduleWith({ mon: [win('22:00', '06:00')] });
  assert.equal(getActiveBlockEnd(overnight, dateAt(0, 23, 0)), dateAt(1, 6, 0).getTime());
  assert.equal(getActiveBlockEnd(overnight, dateAt(1, 2, 0)), dateAt(1, 6, 0).getTime());

  const chain = scheduleWith({
    mon: [win('22:00', '06:00')],
    tue: [win('05:00', '08:00')],
  });
  assert.equal(getActiveBlockEnd(chain, dateAt(0, 23, 0)), dateAt(1, 8, 0).getTime());
});

test('getNextStart solo devuelve inicios de tramo', () => {
  const weekdays = weekdaySchedule();
  assert.equal(getNextStart(weekdays, dateAt(0, 8, 0)), dateAt(0, 9, 0).getTime());
  assert.equal(getNextStart(weekdays, dateAt(0, 10, 0)), dateAt(1, 9, 0).getTime());
  assert.equal(getNextStart(weekdays, dateAt(4, 18, 0)), dateAt(7, 9, 0).getTime());
  assert.equal(getNextStart(weekdays, dateAt(0, 9, 0)), dateAt(1, 9, 0).getTime());

  const daily = dailySchedule(win('22:00', '06:00'));
  assert.equal(getNextStart(daily, dateAt(1, 23, 0)), dateAt(2, 22, 0).getTime());
  assert.equal(getNextStart(daily, dateAt(2, 5, 0)), dateAt(2, 22, 0).getTime());
  assert.equal(getNextStart(daily, dateAt(2, 6, 0)), dateAt(2, 22, 0).getTime());
  assert.equal(getNextStart(createEmptySchedule(), dateAt(0, 12, 0)), null);
});

test('getNextTransition elige el cambio más cercano entre varios horarios', () => {
  const morning = scheduleWith({ mon: [win('09:00', '10:00')] });
  const afternoon = scheduleWith({ mon: [win('15:00', '16:00')] });

  assert.equal(getNextTransition([], dateAt(0, 8, 0)), null);
  assert.equal(getNextTransition([afternoon, morning], dateAt(0, 8, 0)), dateAt(0, 9, 0).getTime());
  assert.equal(getNextTransition([afternoon, morning], dateAt(0, 9, 30)), dateAt(0, 10, 0).getTime());
  assert.equal(getNextTransition([afternoon, morning], dateAt(0, 11, 0)), dateAt(0, 15, 0).getTime());
});

test('formatScheduleSummary agrupa días y tramos con claridad', () => {
  assert.equal(formatScheduleSummary(createEmptySchedule()), 'Sin horario');
  assert.equal(formatScheduleSummary(null), 'Sin horario');
  assert.equal(formatScheduleSummary(weekdaySchedule()), 'Lun–Vie 09:00–17:00');
  assert.equal(formatScheduleSummary(dailySchedule(win('09:00', '17:00'))), 'Todos los días 09:00–17:00');

  const mixed = scheduleWith({
    mon: [win('09:00', '17:00')],
    tue: [win('09:00', '17:00')],
    wed: [win('09:00', '17:00')],
    thu: [win('09:00', '17:00')],
    fri: [win('09:00', '17:00')],
    sat: [win('10:00', '14:00')],
    sun: [win('10:00', '14:00')],
  });
  assert.equal(formatScheduleSummary(mixed), 'Lun–Vie 09:00–17:00 · Sáb–Dom 10:00–14:00');

  const nonConsecutive = scheduleWith({
    mon: [win('09:00', '17:00')],
    wed: [win('09:00', '17:00')],
    fri: [win('09:00', '17:00')],
  });
  assert.equal(formatScheduleSummary(nonConsecutive), 'Lun, Mié, Vie 09:00–17:00');

  const twoRanges = scheduleWith({
    mon: [win('09:00', '17:00')],
    tue: [win('09:00', '17:00')],
    thu: [win('09:00', '17:00')],
    fri: [win('09:00', '17:00')],
  });
  assert.equal(formatScheduleSummary(twoRanges), 'Lun–Mar, Jue–Vie 09:00–17:00');

  const multipleWindows = scheduleWith({
    mon: [win('09:00', '12:00'), win('14:00', '17:00')],
    wed: [win('22:00', '06:00')],
  });
  assert.equal(
    formatScheduleSummary(multipleWindows),
    'Lun 09:00–12:00, 14:00–17:00 · Mié 22:00–06:00',
  );

  const almostAll = scheduleWith({
    mon: [win('09:00', '17:00')],
    tue: [win('09:00', '17:00')],
    wed: [win('09:00', '17:00')],
    thu: [win('09:00', '17:00')],
    fri: [win('09:00', '17:00')],
    sat: [win('09:00', '17:00')],
    sun: [win('10:00', '14:00')],
  });
  assert.equal(formatScheduleSummary(almostAll), 'Lun–Sáb 09:00–17:00 · Dom 10:00–14:00');
});
