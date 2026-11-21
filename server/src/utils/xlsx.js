/**
 * A report as an Excel workbook (.xlsx) - no dependency, Node's zlib only.
 *
 * ---------------------------------------------------------------------------
 *  WHY NOT JUST THE CSV
 *
 *  A CSV opened in Excel is all text until somebody converts it: quantities do
 *  not sum, dates sort as strings, and a GSM of "0320" loses its zero. This
 *  writes real cells - a `qty` or `money` column as a number, a `date` column
 *  as a date - with a bold, frozen, filterable header row and widths that fit,
 *  so the file is a working spreadsheet the moment it opens.
 *
 *  The values are the report's own, already worked out on the server; nothing
 *  is computed here. The same columns, labels and order as the screen and the
 *  CSV, so the three can never disagree.
 *
 *  An .xlsx is a zip of a handful of XML parts. The zip is written by hand
 *  below (stored central directory, deflated entries, CRC-32) because it is a
 *  page of code and avoids a dependency for one feature.
 * ---------------------------------------------------------------------------
 */

import { deflateRawSync, inflateRawSync } from 'node:zlib';

// ===========================================================================
//  ZIP
// ===========================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip of `{ name, data }` entries, each deflated. */
export function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const packed = deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(0, 10); // time + date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// ===========================================================================
//  CELLS
// ===========================================================================

const esc = (s) =>
  String(s)
    // Characters XML 1.0 cannot carry at all.
    // eslint-disable-next-line no-control-regex -- stripping them is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** A1-style column letters. */
const colName = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Excel's day number for a calendar date (1900 system). */
function excelDate(value) {
  const d = value instanceof Date ? value : new Date(String(value).length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return null;
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day / 86400000 + 25569;
}

/** Style ids in styles.xml below. */
const STYLE = { text: 0, header: 1, qty: 2, money: 3, date: 4, title: 5 };

/**
 * One cell. Numbers stay numbers and dates become dates; anything that will
 * not parse as its format falls back to text rather than being guessed.
 */
function cell(ref, value, format) {
  if (value === null || value === undefined || value === '') return '';
  if (format === 'qty' || format === 'money') {
    const n = Number(value);
    if (Number.isFinite(n)) return `<c r="${ref}" s="${STYLE[format]}"><v>${n}</v></c>`;
  }
  if (format === 'date') {
    const serial = excelDate(value);
    if (serial != null) return `<c r="${ref}" s="${STYLE.date}"><v>${serial}</v></c>`;
  }
  const text = format === 'state' ? String(value).replace(/_/g, ' ') : value;
  return `<c r="${ref}" t="inlineStr" s="${STYLE.text}"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

/** A width that fits the heading and the longest of the first rows. */
function widthOf(col, rows) {
  let longest = String(col.label).length;
  for (const r of rows.slice(0, 500)) {
    const v = r[col.key];
    if (v !== null && v !== undefined) longest = Math.max(longest, String(v).length);
  }
  return Math.min(Math.max(longest + 2, 8), 60);
}

// ===========================================================================
//  THE WORKBOOK
// ===========================================================================

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="165" formatCode="dd-mm-yyyy"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="13"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFB5B5B5"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** The parts every workbook carries, around its sheets. */
function workbook(sheets, definedNames = '') {
  const overrides = sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('\n');
  const sheetTags = sheets
    .map((sh, i) => `<sheet name="${sh.name}" sheetId="${i + 1}"${sh.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`)
    .join('');
  const rels = sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('\n');
  return zip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${overrides}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheetTags}</sheets>
${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sh.xml })),
  ]);
}

const sheetNameOf = (text, fallback) => esc(String(text || fallback).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));

/** The header row as cells. */
const headerCells = (columns, r) =>
  columns
    .map((c, i) => `<c r="${colName(i)}${r}" t="inlineStr" s="${STYLE.header}"><is><t>${esc(c.label)}</t></is></c>`)
    .join('');

/**
 * A report as an .xlsx buffer.
 *
 * @param {{ columns: Array<{key,label,format}>, rows: object[], title?: string, subtitle?: string }} report
 * @returns {Buffer}
 */
export function toXlsx({ columns, rows, title, subtitle }) {
  const lines = [];
  let r = 1;
  // A title block above the table, as on the printed report.
  if (title) {
    lines.push(`<row r="${r}">${cell(`A${r}`, title, 'text').replace(`s="${STYLE.text}"`, `s="${STYLE.title}"`)}</row>`);
    r += 1;
    if (subtitle) {
      lines.push(`<row r="${r}">${cell(`A${r}`, subtitle, 'text')}</row>`);
      r += 1;
    }
    r += 1;
  }
  const headerRow = r;
  lines.push(`<row r="${r}">${headerCells(columns, r)}</row>`);
  for (const row of rows) {
    r += 1;
    lines.push(`<row r="${r}">${columns.map((c, i) => cell(`${colName(i)}${r}`, row[c.key], c.format)).join('')}</row>`);
  }

  const last = colName(Math.max(columns.length - 1, 0));
  const widths = columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${widthOf(c, rows)}" customWidth="1"/>`)
    .join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths}</cols>
<sheetData>${lines.join('')}</sheetData>
<autoFilter ref="A${headerRow}:${last}${Math.max(r, headerRow)}"/>
</worksheet>`;

  const sheetName = sheetNameOf(title, 'Report');
  return workbook(
    [{ name: sheetName, xml: sheet }],
    `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName.replace(/'/g, "''")}'!$A$${headerRow}:$${last}$${Math.max(r, headerRow)}</definedName>`,
  );
}

/**
 * A blank import template: the header row, and a dropdown on every column
 * that names its allowed values.
 *
 * The values live on a hidden second sheet, one column per list, and each
 * dropdown points at its column there. An in-cell list ("Fabric,Accessories")
 * would be simpler, but Excel caps that at 255 characters, which a UOM or
 * colour list passes quickly.
 *
 * The dropdown refuses a TYPED value that is not on the list, but a PASTED one
 * gets through - Excel does not check pastes. The importer still checks every
 * cell against the Master List, so a pasted mistake is refused there instead.
 *
 * @param {{ title: string, columns: Array<{label: string, values?: string[]}>, rows?: number }} spec
 * @returns {Buffer}
 */
export function templateXlsx({ title, columns, rows = 5000 }) {
  const listed = columns
    .map((c, index) => ({ index, label: c.label, values: (c.values ?? []).filter((v) => v !== '' && v != null) }))
    .filter((c) => c.values.length > 0);

  const widths = columns
    .map((c, i) => {
      const longest = Math.max(String(c.label).length, ...(c.values ?? []).map((v) => String(v).length));
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(longest + 4, 12), 40)}" customWidth="1"/>`;
    })
    .join('');

  const validations = listed.map((c, i) => {
    const col = colName(c.index);
    const listCol = colName(i);
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" `
      + `errorTitle="${esc(c.label)}" error="${esc(`Pick a ${c.label} from the list.`)}" sqref="${col}2:${col}${rows + 1}">`
      + `<formula1>Lists!$${listCol}$2:$${listCol}$${c.values.length + 1}</formula1></dataValidation>`;
  });

  const main = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths}</cols>
<sheetData><row r="1">${headerCells(columns, 1)}</row></sheetData>
${validations.length ? `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>` : ''}
</worksheet>`;

  const sheets = [{ name: sheetNameOf(title, 'Import'), xml: main }];

  if (listed.length) {
    const height = Math.max(...listed.map((c) => c.values.length));
    const listRows = [`<row r="1">${headerCells(listed, 1)}</row>`];
    for (let r = 2; r <= height + 1; r += 1) {
      listRows.push(`<row r="${r}">${listed.map((c, i) => cell(`${colName(i)}${r}`, c.values[r - 2], 'text')).join('')}</row>`);
    }
    sheets.push({
      name: 'Lists',
      hidden: true,
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData>${listRows.join('')}</sheetData>
</worksheet>`,
    });
  }

  return workbook(sheets);
}

// ===========================================================================
//  READING
// ===========================================================================

/** An .xlsx starts with a zip's local-file signature. */
export const isXlsx = (buf) =>
  Buffer.isBuffer(buf) && buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

/** Every entry of a zip, by name, read from its central directory. */
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const packed = buf.subarray(dataStart, dataStart + size);
    if (method === 0) files.set(name, packed);
    else if (method === 8) files.set(name, inflateRawSync(packed));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unesc = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });

/** The text of every <t> inside a fragment - a rich-text string has several. */
const textOf = (xml) => {
  let out = '';
  for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
    out += unesc(m[1]);
  }
  return out;
};

const colIndex = (letters) => {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/**
 * The first sheet of an .xlsx as rows of text cells, with empty rows kept so
 * row N here is row N in Excel - the import report's row numbers depend on it.
 *
 * Text, numbers and booleans only, which is all a master import carries. A
 * number is written the way Excel shows it, without binary noise
 * (0.30000000000000004 reads as 0.3).
 */
export function readXlsx(buf) {
  const files = unzip(buf);
  const read = (name) => files.get(name)?.toString('utf8');

  const shared = [];
  const sst = read('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  // The first sheet in the workbook's own tab order, not the first file in the zip.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = read('xl/workbook.xml');
  const rels = read('xl/_rels/workbook.xml.rels');
  const rid = wb && /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  if (rid && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`));
    const target = rel && /Target="([^"]+)"/.exec(rel)?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new Error('no worksheet');

  const rows = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNo = Number(/\br="(\d+)"/.exec(rm[1])?.[1] ?? rows.length + 1);
    const cells = [];
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? '';
      const ref = /\br="([A-Z]+)\d*"/.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = '';
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = textOf(body);
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'str' || type === 'e') text = unesc(v ?? '');
      else if (v !== undefined) {
        const n = Number(v);
        text = Number.isFinite(n) ? String(parseFloat(n.toPrecision(15))) : unesc(v);
      }
      cells[ref ? colIndex(ref) : cells.length] = text;
    }
    while (rows.length < rowNo - 1) rows.push([]);
    rows[rowNo - 1] = Array.from(cells, (c) => c ?? '');
  }
  return rows;
}

export const _internal = { crc32, colName, excelDate, unzip };
