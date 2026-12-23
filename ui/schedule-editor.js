import {
  DAY_KEYS,
  DAY_LONG,
  DAY_SHORT,
  MAX_WINDOWS_PER_DAY,
  createDefaultSchedule,
  createEmptySchedule,
  minutesToTime,
  timeToMinutes,
} from '../lib/schedule.js';

const CHECK_ICON =
  '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.2 4.8 8.7l5-5.4"/></svg>';
const PLUS_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
const X_ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';

/**
 * Editor reutilizable de horario semanal (un bloque por día, con varios tramos).
 * Mantiene el DOM y expone getSchedule(), setSchedule(), highlightInvalid() y clearErrors().
 */
export class ScheduleEditor {
  constructor(container, { schedule = createDefaultSchedule(), onChange = null } = {}) {
    this.container = container;
    this.onChange = onChange;
    this.days = new Map();

    this.container.replaceChildren();
    this.container.classList.add('schedule-editor');

    for (const key of DAY_KEYS) {
      this.buildDay(key);
    }

    this.setSchedule(schedule);
  }

  buildDay(dayKey) {
    const row = document.createElement('div');
    row.className = 'day-row';
    row.dataset.day = dayKey;

    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'day-toggle';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'day-check';
    checkbox.setAttribute('aria-label', `Activar ${DAY_LONG[dayKey]}`);

    const checkBox = document.createElement('span');
    checkBox.className = 'check-box';
    checkBox.setAttribute('aria-hidden', 'true');
    checkBox.innerHTML = CHECK_ICON;

    const dayName = document.createElement('span');
    dayName.className = 'day-name';
    dayName.textContent = DAY_SHORT[dayKey];

    toggleLabel.append(checkbox, checkBox, dayName);

    const rangesEl = document.createElement('div');
    rangesEl.className = 'day-ranges';

    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'add-range-btn';
    addButton.title = `Añadir otro tramo (${DAY_LONG[dayKey]})`;
    addButton.setAttribute('aria-label', `Añadir otro tramo para ${DAY_LONG[dayKey]}`);
    addButton.innerHTML = PLUS_ICON;

    row.append(toggleLabel, rangesEl, addButton);

    const day = { row, checkbox, rangesEl, addButton, ranges: [] };
    this.days.set(dayKey, day);

    checkbox.addEventListener('change', () => {
      this.syncDay(dayKey);
      this.emitChange();
    });

    addButton.addEventListener('click', () => {
      if (!checkbox.checked || day.ranges.length >= MAX_WINDOWS_PER_DAY) return;
      const suggestion = this.suggestNextRange(day);
      const range = this.appendRange(dayKey, suggestion);
      this.syncDay(dayKey);
      this.emitChange();
      range.startInput.focus();
      range.startInput.select?.();
    });

    this.container.append(row);
  }

  createRangeRow(dayKey, values) {
    const rangeRow = document.createElement('div');
    rangeRow.className = 'range-row';

    const startInput = document.createElement('input');
    startInput.type = 'time';
    startInput.className = 'time-input range-start';
    startInput.step = '60';
    startInput.required = true;
    startInput.value = values.start ?? '';

    const separator = document.createElement('span');
    separator.className = 'range-sep';
    separator.textContent = '–';
    separator.setAttribute('aria-hidden', 'true');

    const endInput = document.createElement('input');
    endInput.type = 'time';
    endInput.className = 'time-input range-end';
    endInput.step = '60';
    endInput.required = true;
    endInput.value = values.end ?? '';

    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'remove-range-btn';
    removeButton.title = 'Quitar este tramo';
    removeButton.innerHTML = X_ICON;

    rangeRow.append(startInput, separator, endInput, removeButton);

    const range = { rangeRow, startInput, endInput, removeButton };

    const handleEdit = () => {
      rangeRow.classList.remove('has-error');
      this.emitChange();
    };
    startInput.addEventListener('input', handleEdit);
    endInput.addEventListener('input', handleEdit);
    startInput.addEventListener('change', handleEdit);
    endInput.addEventListener('change', handleEdit);

    removeButton.addEventListener('click', () => {
      const day = this.days.get(dayKey);
      if (!day || day.ranges.length <= 1) return;
      const index = day.ranges.indexOf(range);
      if (index === -1) return;
      day.ranges.splice(index, 1);
      rangeRow.remove();
      this.syncDay(dayKey);
      this.emitChange();
    });

    return range;
  }

  appendRange(dayKey, values) {
    const day = this.days.get(dayKey);
    const range = this.createRangeRow(dayKey, values);
    day.ranges.push(range);
    day.rangesEl.append(range.rangeRow);
    return range;
  }

  suggestNextRange(day) {
    const last = day.ranges[day.ranges.length - 1];
    let startMinutes = last ? timeToMinutes(last.endInput.value) : null;
    if (startMinutes === null) startMinutes = 9 * 60;

    if (startMinutes >= 23 * 60) {
      return { start: '20:00', end: '22:00' };
    }

    const endMinutes = Math.min(startMinutes + 120, 23 * 60 + 59);
    if (endMinutes <= startMinutes) {
      return { start: '20:00', end: '22:00' };
    }
    return { start: minutesToTime(startMinutes), end: minutesToTime(endMinutes) };
  }

  syncDay(dayKey) {
    const day = this.days.get(dayKey);
    const enabled = day.checkbox.checked;

    day.row.classList.toggle('is-off', !enabled);
    day.rangesEl.setAttribute('aria-disabled', String(!enabled));
    day.addButton.disabled = !enabled || day.ranges.length >= MAX_WINDOWS_PER_DAY;
    day.addButton.title =
      day.ranges.length >= MAX_WINDOWS_PER_DAY
        ? `Máximo ${MAX_WINDOWS_PER_DAY} tramos por día`
        : `Añadir otro tramo (${DAY_LONG[dayKey]})`;

    day.ranges.forEach((range, index) => {
      range.startInput.disabled = !enabled;
      range.endInput.disabled = !enabled;
      range.removeButton.disabled = !enabled || day.ranges.length <= 1;
      range.removeButton.setAttribute(
        'aria-label',
        `Quitar tramo ${index + 1} de ${DAY_LONG[dayKey]}`,
      );
      range.startInput.setAttribute(
        'aria-label',
        `Hora de inicio, ${DAY_LONG[dayKey]}, tramo ${index + 1}`,
      );
      range.endInput.setAttribute(
        'aria-label',
        `Hora de fin, ${DAY_LONG[dayKey]}, tramo ${index + 1}`,
      );
    });
  }

  emitChange() {
    if (typeof this.onChange === 'function') this.onChange();
  }

  setSchedule(schedule) {
    for (const key of DAY_KEYS) {
      const day = this.days.get(key);
      const rawWindows = Array.isArray(schedule?.[key]) ? schedule[key] : [];
      const windows = rawWindows
        .filter((window) => window && typeof window.start === 'string' && typeof window.end === 'string')
        .slice(0, MAX_WINDOWS_PER_DAY);

      day.rangesEl.replaceChildren();
      day.ranges = [];
      day.checkbox.checked = windows.length > 0;

      if (windows.length === 0) {
        this.appendRange(key, { start: '09:00', end: '17:00' });
      } else {
        for (const window of windows) {
          this.appendRange(key, { start: window.start, end: window.end });
        }
      }
      this.syncDay(key);
    }
    this.clearErrors();
  }

  getSchedule() {
    const schedule = createEmptySchedule();
    for (const key of DAY_KEYS) {
      const day = this.days.get(key);
      if (!day.checkbox.checked) continue;
      schedule[key] = day.ranges.map((range) => ({
        start: range.startInput.value.slice(0, 5),
        end: range.endInput.value.slice(0, 5),
      }));
    }
    return schedule;
  }

  highlightInvalid() {
    let found = false;
    for (const day of this.days.values()) {
      if (!day.checkbox.checked) continue;
      for (const range of day.ranges) {
        const start = range.startInput.value.slice(0, 5);
        const end = range.endInput.value.slice(0, 5);
        const invalid = !start || !end || start === end;
        range.rangeRow.classList.toggle('has-error', invalid);
        if (invalid) found = true;
      }
    }
    return found;
  }

  clearErrors() {
    for (const day of this.days.values()) {
      for (const range of day.ranges) {
        range.rangeRow.classList.remove('has-error');
      }
    }
  }
}
