// Tables from elsewhere: cells copied in Numbers, Excel or Google Sheets, a Markdown table, or a CSV file. Pure, no DOM.
const MOST = 180_000; // characters, a little under what one item may keep

/** Rows of cells. Quoted cells may hold the separator, quotes and line breaks. */
export function cellsOf(text, separator) {
  const rows = [[]]; let cell = ''; let quoted = false;
  const end = () => { rows.at(-1).push(cell.trim()); cell = ''; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; } else if (c === separator) end(); else if (c === '\n') { end(); rows.push([]); } else if (c !== '\r') cell += c;
  }
  end();
  return rows.filter((r) => r.some(Boolean));
}

function markdown(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3 || !lines.every((l) => l.startsWith('|')) || !/^\|(?:\s*:?-+:?\s*\|)+$/.test(lines[1])) return null;
  return [lines[0], ...lines.slice(2)].map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\*\*|`/g, '')));
}

// A number with a leading zero, or a very long one, is a code or a phone number: it stays as it was written.
const NUMBER = /^-?\$?-?(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?%?$/;
const YES = /^(?:true|yes)$/i; const NO = /^(?:false|no)$/i;

/** What a sheet keeps, { columns, rows }, plus how many rows did not fit. Null when the text is not a table. */
export function tableFrom(text, { file = false } = {}) {
  const clean = String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').trim(); if (!clean) return null;
  const first = clean.split('\n')[0];
  const all = markdown(clean) || (first.includes('\t') || !file ? cellsOf(clean, '\t') : cellsOf(clean, first.split(';').length > first.split(',').length ? ';' : ','));
  const width = Math.max(...all.map((r) => r.length));
  if (all.length < 2 || width < 2 || width > 30) return null;
  if (!file && all.filter((r) => r.length < 2).length > all.length / 4) return null; // a text with a stray tab in it
  const headed = all[0].every((c) => c && !NUMBER.test(c)) && all[0].length > 1;
  const body = headed ? all.slice(1) : all;
  const columns = Array.from({ length: width }, (_, i) => {
    const filled = body.map((r) => r[i]).filter(Boolean); const name = (headed && all[0][i]) || '';
    const kind = !filled.length ? null : filled.every((c) => NUMBER.test(c)) ? (filled.some((c) => c.includes('$')) ? 'money' : filled.every((c) => c.endsWith('%')) ? 'percent' : 'number') : filled.every((c) => YES.test(c) || NO.test(c)) ? 'check' : filled.every((c) => /^\d{4}-\d{2}-\d{2}$/.test(c)) ? 'date' : null;
    return { name: name.slice(0, 80), ...(kind && { kind }) };
  });
  const value = (c, kind) => (!c ? (kind === 'check' ? false : null) : kind === 'check' ? YES.test(c) : ['number', 'money', 'percent'].includes(kind) ? Number(c.replace(/[$,%]/g, '')) : c.slice(0, 2000));
  const rows = []; let size = JSON.stringify(columns).length;
  for (const r of body.slice(0, 2000)) { const row = columns.map((c, i) => value(r[i], c.kind)); size += JSON.stringify(row).length + 1; if (size > MOST) break; rows.push(row); }
  return rows.length ? { table: { columns, rows }, left: body.length - rows.length } : null;
}
