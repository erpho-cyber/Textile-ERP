/**
 * Choosing what to buy from the Item Master.
 *
 * A purchase order no longer composes its item out of separate dropdowns
 * (category, sub category, colour, GSM, UOM); it picks one item the master
 * holds, and that fills every one of those columns. The server refuses a line
 * whose item the master lacks, and the GRN against it receives into that same
 * item - see masterItemFor() on the server.
 *
 * Matching is on the same eight columns that make an item distinct, so a line
 * filled some other way (from a BOM, a quotation, an older PO) still shows the
 * master item it is - or that there is none.
 */

import { useEffect, useState } from 'react';
import { RecordSelect } from './ui.jsx';
import { inventory as inventoryApi } from '../services/erp.js';

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** The seven identity columns, from an item (itemCategory) or a PO line (item). */
export const identityKey = (x) =>
  [
    x.itemCategory ?? x.item,
    x.subCategory,
    x.accessoriesItem,
    x.colorCode,
    x.gsm,
    x.count,
    x.uom,
  ]
    .map(norm)
    .join('|');

/** How an item reads in the picker: its code, then what it is. */
export function itemLabel(i) {
  const what = [i.itemCategory, i.subCategory || i.accessoriesItem].filter(Boolean).join(' ');
  return [i.itemCode, what, i.colorCode, i.gsm, i.count, i.uom].filter(Boolean).join(' · ');
}

/** What the item is beyond its name - for a read-only "detail" cell. */
export function itemDetail(x) {
  return [x.subCategory || x.accessoriesItem, x.gsm, x.content, x.count].filter(Boolean).join(' · ');
}

/** The PO line fields an Item Master item sets. */
export function lineFromItem(i, line = {}) {
  return {
    item: i.itemCategory,
    subCategory: i.subCategory ?? '',
    accessoriesItem: i.accessoriesItem ?? '',
    colorCode: i.colorCode ?? '',
    gsm: i.gsm ?? '',
    count: i.count ?? '',
    content: i.content ?? '',
    uom: i.uom,
    hsnCode: line.hsnCode || i.hsnCode || '',
  };
}

/** The active master items, loaded once per screen. `null` while loading. */
export function useMasterItems() {
  const [items, setItems] = useState(null);
  useEffect(() => {
    inventoryApi
      .itemOptions()
      .then(setItems)
      .catch(() => setItems([]));
  }, []);
  return items;
}

/** The master item a line names, if the master holds it. */
export function matchItem(items, line) {
  if (!items || !(line.item || line.itemCategory)) return null;
  const key = identityKey(line);
  return items.find((i) => identityKey(i) === key) ?? null;
}

export default function ItemMasterSelect({ items, line, onPick, id, ...props }) {
  const current = matchItem(items, line);
  const missing = Boolean(items && (line.item || line.itemCategory) && !current);
  return (
    <>
      <RecordSelect
        id={id}
        options={items ?? []}
        loading={items === null}
        getValue={(i) => i.id}
        getLabel={itemLabel}
        placeholder="Select item…"
        value={current?.id ?? ''}
        onChange={(e) => {
          const picked = (items ?? []).find((i) => i.id === e.target.value);
          if (picked) onPick(picked);
        }}
        error={missing ? { message: 'Not in the Item Master' } : undefined}
        {...props}
      />
      {missing && <div className="im-missing">Not in the Item Master</div>}
    </>
  );
}
