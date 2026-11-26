'use strict';

const TIMEZONE = process.env.GAME_TIMEZONE || 'Asia/Shanghai';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dateTimeFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** YYYY-MM-DD in the configured competition timezone. */
function dateKey(date = new Date()) {
  return dateFormatter.format(date);
}

/** YYYY-MM-DD HH:mm:ss in the configured competition timezone. */
function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return dateTimeFormatter.format(date).replace(',', '');
}

function isDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Names are display data: trim, collapse whitespace and drop control chars.
 * Length is counted in code points so Chinese names behave as expected.
 */
function normalizeName(input) {
  return String(input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeEmployeeNo(input) {
  return String(input ?? '').trim();
}

function nameLength(name) {
  return [...name].length;
}

function toInt(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value);
  return NaN;
}

function httpError(status, message, code = 'ERROR') {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

/** RFC 4180-ish escaping, plus a guard against spreadsheet formula injection. */
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvLine(cells) {
  return cells.map(csvCell).join(',');
}

module.exports = {
  TIMEZONE,
  dateKey,
  formatDateTime,
  isDateKey,
  normalizeName,
  normalizeEmployeeNo,
  nameLength,
  toInt,
  httpError,
  csvLine,
};
