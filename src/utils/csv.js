/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

/** Minimal RFC-4180 CSV parser (quoted fields, "" escapes, newlines inside quotes). Returns string[][]. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

/** "$1,245,085.00" -> 1245085, "-35%" / "" / "n/a" -> null. Accepts "(1,000)" as negative. */
function parseMoney(v) {
  if (v === null || v === undefined) return null;
  let s = String(v).trim();
  if (!s || s.includes('%')) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  s = s.replace(/[^0-9.]/g, '');
  if (!s || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** "TRUE"/"FALSE"/checkbox text -> boolean (anything else, including blank, is false). */
const parseBool = (v) => /^(true|yes|1|✓|☑)$/i.test(String(v ?? '').trim());

module.exports = { parseCsv, parseMoney, parseBool };
