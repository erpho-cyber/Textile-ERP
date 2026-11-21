/**
 * Rolls from the mill's packing list, read from an Excel (.xlsx) or CSV file.
 *
 * The packing list arrives as a spreadsheet - roll number, metres, often shade
 * and dye lot - and typing forty rows of it back in is where a 46.5 becomes a
 * 64.5. The file is read here, in the browser, into the same roll rows the
 * form already shows, so every figure is still seen and still checked against
 * the receiving quantity before anything is posted.
 *
 * Columns are found by their heading - "Roll No", "Qty" / "Meters" / "Length",
 * "Shade", "Dye Lot" - in any order. A sheet with no recognisable heading is
 * read as Roll No, Qty, Shade, Dye Lot from the first column. A "Total" row
 * is skipped.
 */

import { useRef, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';

const HEADINGS = {
  rollNo: /^roll\s*(no\.?|number|#)?$/i,
  qty: /^(qty|quantity|meters?|metres?|mtrs?\.?|length|kgs?|weight)\b/i,
  shade: /^shade/i,
  dyeLot: /^(dye\s*)?lot(\s*no\.?)?$/i,
};

const cell = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** The simple CSV a spreadsheet saves: commas, optional double quotes. */
function parseCsv(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const out = [];
      let cur = '';
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quoted) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else if (ch === '"') quoted = false;
          else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') {
          out.push(cur);
          cur = '';
        } else cur += ch;
      }
      out.push(cur);
      return out;
    });
}

/** Sheet rows -> roll rows. Throws with the sheet's row number on a bad quantity. */
export function rollsFromRows(rows) {
  const headerAt = rows.findIndex((r) => r.some((c) => HEADINGS.qty.test(cell(c))) && r.some((c) => HEADINGS.rollNo.test(cell(c))));
  let cols = { rollNo: 0, qty: 1, shade: 2, dyeLot: 3 };
  if (headerAt >= 0) {
    const head = rows[headerAt].map(cell);
    cols = Object.fromEntries(
      Object.entries(HEADINGS).map(([k, re]) => [k, head.findIndex((h) => re.test(h))]),
    );
  }
  const at = (r, k) => (cols[k] >= 0 ? cell(r[cols[k]]) : '');

  const rolls = [];
  rows.forEach((r, i) => {
    if (i <= headerAt) return;
    const rollNo = at(r, 'rollNo');
    const qtyText = at(r, 'qty').replace(/,/g, '');
    if (/^total/i.test(rollNo) || (!rollNo && !qtyText)) return;
    const qty = Number(qtyText);
    if (!qtyText || !Number.isFinite(qty) || qty <= 0) {
      throw new Error(`Row ${i + 1}: "${at(r, 'qty')}" is not a roll quantity.`);
    }
    // A "Dye Lot" column, if the sheet has one, is recognised and ignored.
    rolls.push({ rollNo, qty: String(qty), shade: at(r, 'shade') });
  });
  if (rolls.length === 0) throw new Error('No rolls found in that file.');
  return rolls;
}

/** The rolls' total, to the four places a quantity is stored to. */
export const rollsTotal = (rolls) => String(Math.round(rolls.reduce((a, r) => a + Number(r.qty), 0) * 10000) / 10000);

/**
 * @param {{ onRolls: (rolls: {rollNo, qty, shade, dyeLot}[]) => void, className?: string }} props
 */
export default function RollImport({ onRolls, className = 'btn btn-sm' }) {
  const input = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function read(file) {
    setError('');
    setBusy(true);
    try {
      if (/\.xls$/i.test(file.name)) throw new Error('Save the file as .xlsx and choose it again.');
      const rows = /\.csv$/i.test(file.name) ? parseCsv(await file.text()) : await readSheet(file);
      onRolls(rollsFromRows(rows));
    } catch (e) {
      setError(e.message || 'That file could not be read.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".xlsx,.csv"
        style={{ display: 'none' }}
        onChange={(e) => e.target.files?.[0] && read(e.target.files[0])}
      />
      <button type="button" className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Reading…' : 'Import from Excel'}
      </button>
      {error && <span style={{ color: 'var(--danger)', fontSize: 12.5, marginLeft: 8 }}>{error}</span>}
    </>
  );
}
