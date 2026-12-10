/**
 * MULTI-LINE PURCHASE DOCUMENTS - one vendor, many items.
 *
 * A tote needs webbing, zipper, puller, D-rings, buckles, lining, thread,
 * labels and cartons, usually from one vendor on one PO and one bill. These
 * screens raise and show that document as one thing:
 *
 *   /purchase-orders/new-document     PoDocumentForm
 *   /purchase-orders/documents/:id    PoDocumentDetail  (approve all, print)
 *   /quotations/new-document          QuotationDocumentForm
 *   /quotations/documents/:id         QuotationDocumentDetail
 *   /grns/new-document                GrnDocumentForm
 *   /grns/documents/:id               GrnDocumentDetail
 *
 * Every line is still the per-item record it always was - its own ceilings,
 * tolerances, approval and receipts - and each line keeps its own detail
 * screen, linked from here. Nothing on these screens multiplies anything the
 * server stores; line values shown while typing are labelled previews.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { PurchaseOrderSheet } from '../print/DocumentPrint.jsx';
import {
  gatePasses as gpApi,
  grns as grnApi,
  orders as ordersApi,
  purchaseOrders as poApi,
  quotations as quotationsApi,
  vendors as vendorsApi,
} from '../../services/erp.js';
import {
  Alert,
  CollapsibleField,
  EnumSelect,
  Field,
  MasterSelect,
  Modal,
  PageHeader,
  RecordSelect,
  Spinner,
  StationerySelect,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../components/ui.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import ItemMasterSelect, { itemDetail, lineFromItem, matchItem, useMasterItems } from '../../components/ItemMasterSelect.jsx';
import RollImport, { rollsTotal } from '../../components/RollImport.jsx';
import PurchaseOrderForm from './PurchaseOrderForm.jsx';
import { fmtDate, fmtDateTime, fmtOrder, fmtOrderStyle, fmtVendor, todayInput } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';
import { DocTitle, Figure, Figures } from '../shared/Detail.jsx';

// Kolkata's calendar date, not UTC's - before 05:30 IST those differ by a day.
const today = todayInput;
const money = (v) =>
  v === null || v === undefined || v === '' || Number.isNaN(Number(v))
    ? '-'
    : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 4 }));
const isAccessory = (l) => l.item === 'Accessories' || Boolean(l.accessoriesItem);
const isStationery = (l) => l.item === 'Stationery';
/**
 * The item as it was picked on the PO - category and sub-category ("Fabric
 * 10 oz"), or the accessory for an accessory line - without the colour, GSM
 * and content the stock item's long description strings together. Colour has
 * its own column wherever this is used.
 */
const itemName = (l) =>
  [l.item, l.subCategory || l.accessoriesItem]
    .filter(Boolean)
    .join(' ') || '-';
const describe = (l) =>
  [l.item, l.subCategory, l.accessoriesItem, l.size ? `Size ${l.size}` : null, l.colorCode]
    .filter(Boolean)
    .join(', ');

const DOC_BADGE = {
  PENDING: 'badge-pending',
  PARTLY_APPROVED: 'badge-info',
  APPROVED: 'badge-approved',
  REJECTED: 'badge-rejected',
  CANCELLED: 'badge-inactive',
};
function DocStatus({ status }) {
  return <span className={`badge ${DOC_BADGE[status] ?? 'badge-inactive'}`}>{String(status ?? '').replace(/_/g, ' ')}</span>;
}

let seq = 0;
const key = () => `l${(seq += 1)}`;

function useVendorsAndOrders() {
  const [vendors, setVendors] = useState(null);
  const [orders, setOrders] = useState([]);
  useEffect(() => {
    vendorsApi.options().then(setVendors).catch(loadFailed(setVendors, 'vendors'));
    ordersApi.options().then(setOrders).catch(loadFailed(setOrders, 'orders'));
  }, []);
  return { vendors, orders };
}

/** A server refusal that names a line ("lines.2.qty") lands on that line. */
function lineOfError(e) {
  const field = e?.details?.field ?? Object.keys(e?.fieldErrors ?? {})[0] ?? '';
  const m = /^lines\.(\d+)/.exec(field);
  return m ? Number(m[1]) : null;
}

/**
 * The fields of one material, shared by the PO and quotation line grids.
 * `fabricSpec` adds GSM and content under a fabric's sub category - a PO
 * cannot be approved for fabric without them.
 */
function MaterialCells({ line, set, fabricSpec = false }) {
  const acc = isAccessory(line);
  return (
    <>
      <td style={{ minWidth: 150 }}>
        <MasterSelect listCode="ItemCategory" value={line.item} currentValue={line.item} aria-label="Item"
          onChange={(e) =>
            set({
              item: e.target.value,
              subCategory: '',
              accessoriesItem: '',
              gsm: '',
              content: '',
              // What came with the old item (its quotation, GSM) is not this one's.
              carry: undefined,
              // Stationery is never ordered against a style.
              ...(e.target.value === 'Stationery' ? { orderMode: 'BULK' } : {}),
            })
          } />
      </td>
      <td style={{ minWidth: 200 }}>
        {isStationery(line) ? (
          <StationerySelect value={line.subCategory} currentValue={line.subCategory} aria-label="Stationery item"
            onChange={(e) => set({ subCategory: e.target.value })} />
        ) : acc ? (
          <MasterSelect listCode="AccessoriesItem" value={line.accessoriesItem} currentValue={line.accessoriesItem}
            aria-label="Accessories item" onChange={(e) => set({ accessoriesItem: e.target.value })} />
        ) : (
          <>
            <MasterSelect listCode="FabricSubCat" value={line.subCategory} currentValue={line.subCategory}
              aria-label="Sub category" onChange={(e) => set({ subCategory: e.target.value })} />
            {fabricSpec && (
              <>
                <div style={{ marginTop: 4 }}>
                  <MasterSelect listCode="GSM" value={line.gsm} currentValue={line.gsm} placeholder="GSM…"
                    aria-label="GSM" onChange={(e) => set({ gsm: e.target.value })} />
                </div>
                <div style={{ marginTop: 4 }}>
                  <MasterSelect listCode="FabricContent" value={line.content} currentValue={line.content}
                    placeholder="Content…" aria-label="Fabric content" onChange={(e) => set({ content: e.target.value })} />
                </div>
              </>
            )}
          </>
        )}
      </td>
      <td style={{ minWidth: 120 }}>
        <MasterSelect listCode="ColorCode" value={line.colorCode} currentValue={line.colorCode} aria-label="Color"
          onChange={(e) => set({ colorCode: e.target.value })} />
      </td>
      <td style={{ minWidth: 130 }}>
        <MasterSelect listCode="UOM" value={line.uom} currentValue={line.uom} aria-label="UOM"
          onChange={(e) => set({ uom: e.target.value })} />
      </td>
    </>
  );
}

/**
 * A purchase order line's item, taken from the Item Master: one picker in the
 * Item column, and what it fills shown read-only beside it. Same four columns
 * as MaterialCells, so the grid keeps its shape.
 */
function MasterItemCells({ line, set, items }) {
  const picked = matchItem(items, line);
  const shown = picked ?? line;
  return (
    <>
      <td style={{ minWidth: 280 }}>
        <ItemMasterSelect
          items={items}
          line={line}
          aria-label="Item"
          onPick={(i) =>
            set({
              ...lineFromItem(i, line),
              // What came with the old item (its quotation) is not this one's.
              carry: undefined,
              // Stationery is never ordered against a style.
              ...(i.itemCategory === 'Stationery' ? { orderMode: 'BULK' } : {}),
            })
          }
        />
      </td>
      <td className="im-readonly">{itemDetail(shown) || <span className="faint">-</span>}</td>
      <td className="im-readonly">{shown.colorCode || <span className="faint">-</span>}</td>
      <td className="im-readonly">{shown.uom || <span className="faint">-</span>}</td>
    </>
  );
}

function NumCell({ value, onChange, label, width = 110 }) {
  return (
    <td className="num" style={{ minWidth: width }}>
      <TextInput type="number" inputMode="decimal" min="0" step="any" aria-label={label} value={value}
        style={{ width, textAlign: 'right' }} onChange={(e) => onChange(e.target.value)} />
    </td>
  );
}

const blankPoLine = () => ({
  key: key(), item: '', subCategory: '', accessoriesItem: '', gsm: '', content: '', count: '', colorCode: '', uom: '',
  orderQty: '', rate: '', hsnCode: '', orderMode: 'AS_PER_STYLE', orderId: '', containerNo: '', remarks: '',
});

const ORDER_MODES = [
  { value: 'AS_PER_STYLE', label: 'As per style' },
  { value: 'BULK', label: 'Bulk' },
];

/** A PO line for one BOM material the order needs, at its requirement. */
const bomPoLine = (m, orderId) => ({
  ...blankPoLine(),
  orderId: orderId ?? '',
  item: m.itemCategory,
  subCategory: m.subCategory ?? '',
  accessoriesItem: m.accessoriesItem ?? '',
  gsm: m.gsm ?? '',
  content: m.content ?? '',
  count: m.count ?? '',
  colorCode: m.colorCode ?? '',
  uom: m.uom,
  orderQty: m.qty,
  hsnCode: m.hsnCode ?? '',
  orderMode: 'AS_PER_STYLE',
});
const materialKey = (l) =>
  [l.item, l.subCategory, l.accessoriesItem, l.colorCode, l.gsm, l.count, l.uom].map((v) => v || '').join('|');
const isBlankLine = (l) => !l.item && !l.orderQty && l.rate === '';

/**
 * The single PO form's values as this grid's first line, when "Add an item"
 * there brought them here. What the grid has no column for - the quotation
 * and the excess - rides along in `carry` and is sent as typed.
 */
function lineFromPo(v) {
  if (!v?.item) return null;
  const s = (x) => (x === undefined || x === null ? '' : String(x));
  return {
    ...blankPoLine(),
    item: v.item,
    subCategory: s(v.subCategory),
    accessoriesItem: s(v.accessoriesItem),
    gsm: s(v.gsm),
    content: s(v.content),
    count: s(v.count),
    colorCode: s(v.colorCode),
    uom: s(v.uom),
    orderQty: s(v.orderQty),
    rate: s(v.rate),
    hsnCode: s(v.hsnCode),
    orderMode: v.orderMode || 'AS_PER_STYLE',
    orderId: s(v.orderId),
    remarks: s(v.remarks),
    carry: {
      quotationId: v.quotationId || undefined,
      styleId: v.styleId || undefined,
      excessAllowed:
        v.excessAllowedPct === '' || v.excessAllowedPct === undefined
          ? undefined
          : String(Number(v.excessAllowedPct) / 100),
    },
  };
}

// ===========================================================================
//  PURCHASE ORDER - new document
// ===========================================================================

export function PoDocumentForm() {
  // What can be bought: the Item Master's active items.
  const masterItems = useMasterItems();
  const navigate = useNavigate();
  const fromPo = useLocation().state?.fromPo;
  const { vendors, orders } = useVendorsAndOrders();
  const [head, setHead] = useState({
    vendorId: fromPo?.vendorId ?? '',
    poDate: fromPo?.poDate || today(),
    orderId: fromPo?.orderId ?? '',
    containerNo: fromPo?.containerNo ?? '',
    address: fromPo?.address ?? '',
    deliveryDate: '',
    paymentTerms: '',
    headerRemarks: '',
  });
  // Choosing the vendor fills the delivery address from the Vendor Master;
  // it stays editable, and a vendor with none leaves what was typed.
  function setHeadVendor(e) {
    const v = (vendors ?? []).find((x) => x.id === e.target.value);
    setHead((h) => ({ ...h, vendorId: e.target.value, address: v?.address || h.address }));
  }
  const [lines, setLines] = useState(() => {
    const first = lineFromPo(fromPo);
    return first
      ? [first, { ...blankPoLine(), orderMode: first.orderMode, orderId: first.orderId }]
      : [blankPoLine()];
  });
  const [error, setError] = useState('');
  const [badLine, setBadLine] = useState(null);
  const [busy, setBusy] = useState(false);

  const setH = (k) => (e) => setHead((h) => ({ ...h, [k]: e.target.value }));
  const setLine = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const total = lines.reduce((a, l) => a + (Number(l.orderQty) || 0) * (Number(l.rate) || 0), 0);

  /** The header order is shown on every line that follows it, and moves them with it. */
  function setHeadOrder(e) {
    const next = e.target.value;
    setLines((ls) => ls.map((l) => (!l.orderId || l.orderId === head.orderId ? { ...l, orderId: next } : l)));
    // The order's container too, unless a different one has been typed.
    const containerOf = (id) => orders.find((o) => o.id === id)?.containerNo ?? '';
    setHead((h) => ({
      ...h,
      orderId: next,
      containerNo: !h.containerNo || h.containerNo === containerOf(h.orderId) ? containerOf(next) : h.containerNo,
    }));
  }
  const addLine = () =>
    setLines((ls) => {
      const last = ls[ls.length - 1];
      return [...ls, { ...blankPoLine(), orderMode: last?.orderMode ?? 'AS_PER_STYLE', orderId: last?.orderId || head.orderId }];
    });
  const removeLine = (k) => setLines((ls) => ls.filter((x) => x.key !== k));

  /*
   * The order's styles already say what has to be bought, so its BOM fills the
   * grid: one line per material, at the server's requirement for the effective
   * order quantity. Automatic while the grid is still empty; afterwards the
   * button adds only the materials not on it yet, so nothing typed is lost.
   */
  const [materials, setMaterials] = useState([]);
  const fillFromBom = useCallback((list, orderId) => {
    setLines((ls) => {
      const kept = ls.filter((l) => !isBlankLine(l));
      const have = new Set(kept.map(materialKey));
      const added = list.map((m) => bomPoLine(m, orderId)).filter((l) => !have.has(materialKey(l)));
      const next = [...kept, ...added];
      return next.length ? next : [blankPoLine()];
    });
  }, []);
  useEffect(() => {
    if (!head.orderId) {
      setMaterials([]);
      return;
    }
    let live = true;
    ordersApi
      .get(head.orderId)
      .then((o) => {
        if (!live) return;
        const list = o.materials ?? [];
        setMaterials(list);
        setLines((ls) => (ls.every(isBlankLine) && list.length ? list.map((m) => bomPoLine(m, head.orderId)) : ls));
      })
      .catch(() => live && setMaterials([]));
    return () => {
      live = false;
    };
  }, [head.orderId]);
  const ready = head.vendorId && lines.every((l) => l.item && l.uom && Number(l.orderQty) > 0 && l.rate !== '');

  async function save() {
    setBusy(true);
    setError('');
    setBadLine(null);
    try {
      const doc = await poApi.createDocument({
        vendorId: head.vendorId,
        poDate: head.poDate || undefined,
        orderId: head.orderId || null,
        containerNo: head.containerNo.trim() || undefined,
        deliveryDate: head.deliveryDate || null,
        paymentTerms: head.paymentTerms || undefined,
        headerRemarks: head.headerRemarks || undefined,
        address: head.address.trim() || undefined,
        lines: lines.map((l) => ({
          item: l.item,
          subCategory: isAccessory(l) ? undefined : l.subCategory || undefined,
          accessoriesItem: isAccessory(l) ? l.accessoriesItem || undefined : undefined,
          gsm: isAccessory(l) || isStationery(l) ? undefined : l.gsm || undefined,
          content: isAccessory(l) || isStationery(l) ? undefined : l.content || undefined,
          count: l.count || undefined,
          colorCode: l.colorCode || undefined,
          uom: l.uom,
          orderQty: String(l.orderQty),
          rate: String(l.rate),
          hsnCode: l.hsnCode || undefined,
          orderMode: l.orderMode,
          orderId: l.orderId || undefined,
          // Blank means "as the document" - the server fills it from the header.
          containerNo: l.containerNo.trim() || undefined,
          remarks: l.remarks || undefined,
          ...l.carry,
        })),
      });
      navigate(`/purchase-orders/documents/${doc.id}`);
    } catch (e) {
      setError(e.message);
      setBadLine(lineOfError(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="New purchase order"
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/purchase-orders')}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={save}>
              {busy ? 'Raising…' : `Raise PO (${lines.length} line${lines.length === 1 ? '' : 's'})`}
            </button>
          </>
        }
      />
      <Alert kind="error">{error}</Alert>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="form-grid">
            <Field label="Vendor" required>
              <RecordSelect options={vendors ?? []} loading={vendors === null} getValue={(v) => v.id}
                getLabel={fmtVendor}
                placeholder="Select vendor…" value={head.vendorId} onChange={setHeadVendor} />
            </Field>
            <Field label="PO date"><TextInput type="date" value={head.poDate} onChange={setH('poDate')} /></Field>
            <Field label="For buyer order" hint="Default for every line; a line may name another.">
              <RecordSelect options={orders} getValue={(o) => o.id}
                getLabel={fmtOrderStyle}
                placeholder="None (bulk)" value={head.orderId} onChange={setHeadOrder} />
            </Field>
            <Field label="Container No" hint="Default for every line; a line may name another.">
              <TextInput value={head.containerNo} maxLength={40} placeholder="e.g. MSKU7654321" onChange={setH('containerNo')} />
            </Field>
            <Field label="Deliver by"><TextInput type="date" value={head.deliveryDate} onChange={setH('deliveryDate')} /></Field>
            <Field label="Payment terms"><TextInput value={head.paymentTerms} maxLength={150} onChange={setH('paymentTerms')} /></Field>
            <Field label="Delivery address" className="span-2">
              <TextArea rows={2} value={head.address} maxLength={2000} onChange={setH('address')} />
            </Field>
            <CollapsibleField className="span-2">
              <Field label="Remarks"><TextArea rows={2} value={head.headerRemarks} onChange={setH('headerRemarks')} /></Field>
            </CollapsibleField>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span>Items</span>
          <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
            total ₹ {money(total)}
          </span>
        </div>
        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                {/*
                  ORDER SITS BESIDE ITEM, NOT OUT PAST THE AMOUNT.

                  The office raises one PO per style, so on a multi-line
                  document nearly every row is for a DIFFERENT buyer order -
                  and the one column saying which was the eleventh, past
                  Amount and Mode and usually off the right-hand edge. Reading
                  a row meant scrolling away from the item to find its order
                  and back again. They are one fact - "this material, for that
                  order" - so they sit together.
                */}
                <th>#</th><th>Order</th><th>Item (Item Master)</th><th>Detail</th><th>Color</th><th>UOM</th>
                <th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th>
                <th>Mode</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} className={badLine === i ? 'row-bad' : ''}>
                  {/* Remove sits by the number, not past the far edge of a wide grid. */}
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {i + 1}
                    {lines.length > 1 && (
                      <button type="button" className="btn btn-sm" style={{ marginLeft: 6 }}
                        aria-label={`Remove line ${i + 1}`} title="Remove" onClick={() => removeLine(l.key)}>
                        ✕
                      </button>
                    )}
                  </td>
                  <td style={{ minWidth: 170 }}>
                    {/* The style is in the label, as on the single-PO form: the
                        office raises one PO per style, so "which style" is the
                        question being answered here and an order number on its
                        own does not answer it. */}
                    <RecordSelect options={orders} getValue={(o) => o.id} aria-label="Order"
                      getLabel={fmtOrderStyle}
                      placeholder={head.orderId ? 'as document' : 'none'} value={l.orderId}
                      onChange={(e) => setLine(l.key, { orderId: e.target.value })} />
                  </td>
                  <MasterItemCells line={l} set={(p) => setLine(l.key, p)} items={masterItems} />
                  <NumCell label="Quantity" value={l.orderQty} onChange={(v) => setLine(l.key, { orderQty: v })} />
                  <NumCell label="Rate" value={l.rate} onChange={(v) => setLine(l.key, { rate: v })} />
                  <td className="num">{money((Number(l.orderQty) || 0) * (Number(l.rate) || 0))}</td>
                  <td style={{ minWidth: 120 }}>
                    <EnumSelect options={ORDER_MODES} includeBlank={false} value={l.orderMode} aria-label="Order mode"
                      disabled={isStationery(l)} title={isStationery(l) ? 'Stationery is always bought in bulk' : undefined}
                      onChange={(e) => setLine(l.key, { orderMode: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <div className="card-body">
          <button type="button" className="btn" onClick={addLine}>
            Add an item
          </button>
          {materials.length > 0 && (
            <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => fillFromBom(materials, head.orderId)}>
              Fill from BOM
            </button>
          )}
        </div>
      </div>
    </>
  );
}

// ===========================================================================
//  PURCHASE ORDER - the document
// ===========================================================================

function useDoc(loader, id) {
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setDoc(await loader(id));
    } catch (e) {
      setError(e.message);
    }
  }, [loader, id]);
  useEffect(() => { load(); }, [load]);
  return { doc, setDoc, error, load };
}

function Trail({ history }) {
  if (!history?.length) return null;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-header">Trail</div>
      <div className="card-body">
        {history.map((h) => (
          <div key={h.id} style={{ fontSize: 13, marginBottom: 6 }}>
            <span className="code">{h.documentNo}</span>, <strong>{String(h.action).toLowerCase()}</strong>
            {h.actedByName ? ` by ${h.actedByName}` : ''}, {fmtDateTime(h.actedAt)}
            {h.remarks && <span className="muted"> - {h.remarks}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** "a delivery address" -> "delivery address", for a short "Needs ..." line. */
const needLabel = (m) => m.label.replace(/^(an?|the) /, '');

function AddressDialog({ initial, onCancel, onSave }) {
  const [address, setAddress] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSave(address.trim());
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title="Delivery address" size="narrow" onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || address.trim().length < 3} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }>
      <div className="modal-body">
        <Alert kind="error">{error}</Alert>
        <Field label="Delivery address" required>
          <TextArea rows={3} maxLength={2000} value={address} autoFocus onChange={(e) => setAddress(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** An approved line still waiting for goods - the only kind that can be closed short. */
export const canCloseShort = (l) =>
  l.approvalStatus === 'APPROVED' && !['COMPLETED', 'CANCELLED'].includes(l.status) && Number(l.orderQty) > Number(l.receivedQty);

/** Closes a PO line whose remaining quantity the vendor will not supply. */
export function CloseLineDialog({ line, onCancel, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const left = Number(line.orderQty) - Number(line.receivedQty);
  async function go() {
    setBusy(true);
    setError('');
    try {
      const closed = await poApi.close(line.id, reason.trim());
      onDone(closed);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Close ${line.poId}`} size="narrow" onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={go}>
            {busy ? 'Closing…' : 'Close PO line'}
          </button>
        </>
      }>
      <div className="modal-body">
        <Alert kind="error">{error}</Alert>
        <p style={{ marginTop: 0 }}>
          {itemName(line)}: <strong>{qty(line.receivedQty)}</strong> of {qty(line.orderQty)} {line.uom} received,{' '}
          <strong>{qty(left)} {line.uom}</strong> will not come.
        </p>
        <Field label="Reason" required>
          <TextArea rows={3} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function RejectAll({ onCancel, onReject, what }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={`Reject ${what}`} size="narrow" onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={reason.trim().length < 3} onClick={() => onReject(reason.trim())}>
            Reject every pending line
          </button>
        </>
      }>
      <div className="modal-body">
        <Field label="Reason" required><TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function PoDocumentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { doc, setDoc, error, load } = useDoc(poApi.getDocument, id);
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  // The line being edited, loaded in full - the form needs what the line's
  // own detail screen has, not the document's summary of it.
  const [editing, setEditing] = useState(null);
  const [editingAddress, setEditingAddress] = useState(false);
  const [closing, setClosing] = useState(null);

  async function editLine(lineId) {
    setBanner(null);
    try {
      const po = await poApi.get(lineId);
      if (!po.editable?.canEdit) {
        setBanner({ kind: 'error', text: `${po.poId} can no longer be edited.` });
        return;
      }
      setEditing(po);
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
    }
  }

  async function act(fn, text) {
    setBusy(true);
    setBanner(null);
    try {
      setDoc(await fn());
      setBanner({ kind: 'success', text });
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!doc) return <div className="card"><div className="loading-row"><Spinner label="Loading purchase order…" /></div></div>;

  const canDecide = can('PURCHASE_ORDER.APPROVE') && doc.pendingLines > 0;
  const canEditLines = can('PURCHASE_ORDER.EDIT');
  // Approval would refuse these; saying so here beats an error after the click.
  const incomplete = doc.lines.filter((l) => l.missingForApproval?.length);

  return (
    <>
      <PageHeader
        title={
          <DocTitle no={doc.poNo}>
            <DocStatus status={doc.status} />
          </DocTitle>
        }
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/purchase-orders')}>Back to list</button>
            {can('PURCHASE_ORDER.EXPORT') && (
              <button type="button" className="btn" onClick={() => navigate(`/print/po-document/${doc.id}`)}>Print</button>
            )}
            {canDecide && (
              <>
                <button type="button" className="btn btn-primary" disabled={busy || incomplete.length > 0}
                  title={incomplete.length ? `Complete ${incomplete.map((l) => l.poId).join(', ')} first` : undefined}
                  onClick={() => act(() => poApi.approveDocument(doc.id, {}), 'Every pending line approved.')}>
                  Approve all ({doc.pendingLines})
                </button>
                <button type="button" className="btn btn-danger-hover" disabled={busy} onClick={() => setRejecting(true)}>Reject all</button>
              </>
            )}
          </>
        }
      />
      {banner && <Alert kind={banner.kind} onDismiss={() => setBanner(null)}>{banner.text}</Alert>}

      <Figures>
        <Figure label="Lines" value={doc.lineCount} />
        <Figure label="Pending" value={doc.pendingLines} tone={doc.pendingLines > 0 ? 'warn' : undefined} />
        <Figure label="Total" value={`₹ ${money(doc.totalAmount)}`} />
        <Figure label="Deliver by" value={fmtDate(doc.deliveryDate)} />
      </Figures>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span>{doc.vendor?.vendorName}</span>
        </div>
        <div className="card-body">
          <div className="form-grid detail-grid">
            <Info label="PO date" value={fmtDate(doc.poDate)} />
            <Info label="Deliver by" value={fmtDate(doc.deliveryDate)} />
            <Info label="Payment terms" value={doc.paymentTerms} />
            <Info label="Buyer order" value={doc.order?.orderNo} />
            <Info label="Container No" value={doc.containerNo} />
            <div className="span-2">
              <Info label="Delivery address" value={doc.address || doc.vendor?.address} />
              {canEditLines && doc.pendingLines > 0 && (
                <button type="button" className="btn btn-sm" style={{ marginTop: 4 }} onClick={() => setEditingAddress(true)}>
                  {doc.address || doc.vendor?.address ? 'Change address' : 'Add address'}
                </button>
              )}
            </div>
            {doc.remarks && <Info label="Remarks" value={doc.remarks} className="span-2" />}
          </div>
        </div>
      </div>

      <div className="card">
        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <th>Line</th><th>Item</th><th>Color</th><th>UOM</th>
                <th className="num">Ordered</th><th className="num">Received</th><th className="num">Pending</th>
                <th className="num">Rate</th><th className="num">Amount</th><th>Order</th><th>Container</th><th>Approval</th><th>Status</th>
                {canEditLines && <th />}
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => (
                <tr key={l.id} className="clickable" onClick={() => navigate(`/purchase-orders/${l.id}`)}>
                  <td className="code">{l.poId}</td>
                  <td><strong>{itemName(l)}</strong></td>
                  <td>{[l.colorCode, l.size ? `Size ${l.size}` : null].filter(Boolean).join(', ') || '-'}</td>
                  <td>{l.uom}</td>
                  <td className="num">{qty(l.orderQty)}</td>
                  <td className="num">
                    {qty(l.receivedQty)}
                    {Number(l.receivedQty) > 0 && (
                      <div className="faint">{Math.round(Number(l.receivedPct) * 100)}%</div>
                    )}
                  </td>
                  <td className="num">
                    {l.fullyReceived ? (
                      Number(l.overReceivedQty) > 0 ? (
                        <span className="badge badge-pending">+{qty(l.overReceivedQty)} over</span>
                      ) : (
                        <span className="badge badge-approved">received</span>
                      )
                    ) : (
                      <strong>{qty(l.pendingQty)}</strong>
                    )}
                  </td>
                  <td className="num">{money(l.rate)}</td>
                  <td className="num">{money(l.amount)}</td>
                  <td className="code">{l.order?.orderNo ?? '-'}</td>
                  <td className="code">{l.containerNo ?? '-'}</td>
                  <td>
                    <StatusBadge status={l.approvalStatus} />
                    {l.missingForApproval?.length > 0 && (
                      <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 4 }}>
                        Needs {l.missingForApproval.map(needLabel).join(', ')}
                      </div>
                    )}
                  </td>
                  <td><StatusBadge status={l.status} /></td>
                  {canEditLines && (
                    <td className="actions">
                      {l.approvalStatus === 'PENDING' && l.status !== 'CANCELLED' && (
                        <button type="button" className="btn btn-sm"
                          onClick={(e) => { e.stopPropagation(); editLine(l.id); }}>
                          Edit
                        </button>
                      )}
                      {canCloseShort(l) && (
                        <button type="button" className="btn btn-sm"
                          onClick={(e) => { e.stopPropagation(); setClosing(l); }}>
                          Close
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>

      {/* What came in, receipt by receipt - the goods receipts behind each
          line's Received figure. */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-header">
          <span>Goods received against this PO</span>
          {can('GRN.CREATE') && doc.lines.some((l) => l.approved && !l.fullyReceived && l.status !== 'CANCELLED') && (
            <button type="button" className="btn btn-sm" onClick={() => navigate(`/grns/new-document?vendor=${doc.vendor?.id ?? doc.vendorId}`)}>
              Receive goods
            </button>
          )}
        </div>
        {doc.lines.some((l) => l.receipts?.length) ? (
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>GRN No</th><th>Date</th><th>Bill No</th><th>PO line</th><th>Item</th>
                  <th className="num">Qty received</th><th />
                </tr>
              </thead>
              <tbody>
                {doc.lines.flatMap((l) =>
                  (l.receipts ?? []).map((g) => (
                    <tr key={g.id} className={`clickable ${g.reversed ? 'inactive' : ''}`} onClick={() => navigate(`/grns/${g.id}`)}>
                      <td className="code">{g.grnNo}</td>
                      <td className="nowrap">{fmtDate(g.grnDate)}</td>
                      <td>{g.billNo}</td>
                      <td className="code">{l.poId}</td>
                      <td>
                        <strong>{itemName(l)}</strong>
                        {l.colorCode && <span className="faint">, {l.colorCode}</span>}
                      </td>
                      <td className="num">{qty(g.receivingQty)} {g.uom}</td>
                      <td>{g.reversed ? <span className="badge badge-inactive">reversed</span> : ''}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <div className="card-body faint">Nothing has been received against this purchase order yet.</div>
        )}
      </div>

      <Trail history={doc.history} />

      {rejecting && (
        <RejectAll what={`PO ${doc.poNo}`} onCancel={() => setRejecting(false)}
          onReject={(reason) => {
            setRejecting(false);
            act(() => poApi.rejectDocument(doc.id, reason), 'Every pending line rejected.');
          }} />
      )}
      {closing && (
        <CloseLineDialog
          line={closing}
          onCancel={() => setClosing(null)}
          onDone={async (closed) => {
            setClosing(null);
            setBanner({ kind: 'success', text: `${closed.poId} closed - ${String(closed.status).toLowerCase()}.` });
            await load();
          }}
        />
      )}
      {editingAddress && (
        <AddressDialog
          initial={doc.address || doc.vendor?.address}
          onCancel={() => setEditingAddress(false)}
          onSave={async (address) => {
            setDoc(await poApi.setDocumentAddress(doc.id, address));
            setEditingAddress(false);
            setBanner({ kind: 'success', text: 'Delivery address saved on every pending line.' });
          }}
        />
      )}
      {editing && (
        <Modal title={`Edit ${editing.poId}`} size="wide" onClose={() => setEditing(null)}>
          <PurchaseOrderForm
            purchaseOrder={editing}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setBanner({ kind: 'success', text: `${editing.poId} saved.` });
              setEditing(null);
              await load();
            }}
          />
        </Modal>
      )}
    </>
  );
}

function Info({ label, value, className = '' }) {
  return (
    <div className={`field ${className}`}>
      <label>{label}</label>
      <div className="detail-value">{value || <span className="faint">-</span>}</div>
    </div>
  );
}

/** The vendor's copy - every live line on one sheet. */
export function PoDocumentPrint() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { doc: p, error } = useDoc(poApi.printDocument, id);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!p) return <Spinner label="Preparing…" />;

  /*
    THE SAME SHEET THE SINGLE-ITEM PO PRINTS.

    This page used to lay the document out itself, and so sent the mill a
    different-looking purchase order depending on which form the office had
    raised it on - accessories here, fabric on the other. The layout is now
    imported from the print sheet both go through, and this page is only the
    route and the two buttons.
  */
  return (
    <>
      <div className="page-actions no-print" style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <button type="button" className="btn" onClick={() => navigate(-1)}>Back</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>Print</button>
      </div>
      <PurchaseOrderSheet doc={p} />
    </>
  );
}

// ===========================================================================
//  QUOTATION - one vendor's quote, several items
// ===========================================================================

const blankQuoteLine = () => ({
  key: key(), item: '', subCategory: '', accessoriesItem: '', colorCode: '', uom: '', qty: '', rateQuoted: '', remarks: '',
});

export function QuotationDocumentForm() {
  const navigate = useNavigate();
  const { vendors, orders } = useVendorsAndOrders();
  const [head, setHead] = useState({ vendorId: '', quotationDate: today(), orderId: '', vendorRefNo: '', validUntil: '', remarks: '' });
  const [lines, setLines] = useState([blankQuoteLine()]);
  const [error, setError] = useState('');
  const [badLine, setBadLine] = useState(null);
  const [busy, setBusy] = useState(false);
  const setH = (k) => (e) => setHead((h) => ({ ...h, [k]: e.target.value }));
  const setLine = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const ready = head.vendorId && lines.every((l) => l.item && l.uom && Number(l.qty) > 0 && l.rateQuoted !== '');

  async function save() {
    setBusy(true);
    setError('');
    setBadLine(null);
    try {
      const doc = await quotationsApi.createDocument({
        vendorId: head.vendorId,
        quotationDate: head.quotationDate || undefined,
        orderId: head.orderId || null,
        vendorRefNo: head.vendorRefNo || undefined,
        validUntil: head.validUntil || null,
        remarks: head.remarks || undefined,
        lines: lines.map((l) => ({
          item: l.item,
          subCategory: isAccessory(l) ? undefined : l.subCategory || undefined,
          accessoriesItem: isAccessory(l) ? l.accessoriesItem || undefined : undefined,
          uom: l.uom,
          qty: String(l.qty),
          rateQuoted: String(l.rateQuoted),
          remarks: [l.colorCode && `Color ${l.colorCode}`, l.remarks].filter(Boolean).join('; ') || undefined,
        })),
      });
      navigate(`/quotations/documents/${doc.id}`);
    } catch (e) {
      setError(e.message);
      setBadLine(lineOfError(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="New vendor quotation"
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/quotations')}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={save}>
              {busy ? 'Saving…' : `Record quote (${lines.length} item${lines.length === 1 ? '' : 's'})`}
            </button>
          </>
        }
      />
      <Alert kind="error">{error}</Alert>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="form-grid">
            <Field label="Vendor" required>
              <RecordSelect options={vendors ?? []} loading={vendors === null} getValue={(v) => v.id} getLabel={fmtVendor}
                placeholder="Select vendor…" value={head.vendorId} onChange={setH('vendorId')} />
            </Field>
            <Field label="Date"><TextInput type="date" value={head.quotationDate} onChange={setH('quotationDate')} /></Field>
            <Field label="For buyer order">
              <RecordSelect options={orders} getValue={(o) => o.id} getLabel={fmtOrder} placeholder="None"
                value={head.orderId} onChange={setH('orderId')} />
            </Field>
            <Field label="Vendor's ref no"><TextInput value={head.vendorRefNo} maxLength={60} onChange={setH('vendorRefNo')} /></Field>
            <Field label="Valid until"><TextInput type="date" value={head.validUntil} onChange={setH('validUntil')} /></Field>
            <CollapsibleField className="span-2">
              <Field label="Remarks"><TextArea rows={2} value={head.remarks} onChange={setH('remarks')} /></Field>
            </CollapsibleField>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-header">Items quoted</div>
        <TableWrap>
          <table className="data">
            <thead>
              <tr><th>#</th><th>Item</th><th>Detail</th><th>Color</th><th>UOM</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th><th /></tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} className={badLine === i ? 'row-bad' : ''}>
                  <td>{i + 1}</td>
                  <MaterialCells line={l} set={(p) => setLine(l.key, p)} />
                  <NumCell label="Quantity" value={l.qty} onChange={(v) => setLine(l.key, { qty: v })} />
                  <NumCell label="Rate" value={l.rateQuoted} onChange={(v) => setLine(l.key, { rateQuoted: v })} />
                  <td className="num">{money((Number(l.qty) || 0) * (Number(l.rateQuoted) || 0))}</td>
                  <td className="actions">
                    {lines.length > 1 && (
                      <button type="button" className="btn btn-sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <div className="card-body">
          <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blankQuoteLine()])}>Add an item</button>
        </div>
      </div>
    </>
  );
}

export function QuotationDocumentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { doc, setDoc, error, load } = useDoc(quotationsApi.getDocument, id);
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);

  async function act(fn, text) {
    setBusy(true);
    try {
      setDoc(await fn());
      setBanner({ kind: 'success', text });
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!doc) return <div className="card"><div className="loading-row"><Spinner label="Loading quotation…" /></div></div>;
  const canDecide = can('VENDOR_QUOTATION.APPROVE') && doc.pendingLines > 0;

  return (
    <>
      <PageHeader
        title={
          <DocTitle no={doc.quotationNo}>
            <DocStatus status={doc.status} />
          </DocTitle>
        }
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/quotations')}>Back to list</button>
            {canDecide && (
              <>
                <button type="button" className="btn btn-primary" disabled={busy}
                  onClick={() => act(() => quotationsApi.approveDocument(doc.id, {}), 'Every pending item approved.')}>
                  Approve all ({doc.pendingLines})
                </button>
                <button type="button" className="btn btn-danger-hover" disabled={busy} onClick={() => setRejecting(true)}>Reject all</button>
              </>
            )}
          </>
        }
      />
      {banner && <Alert kind={banner.kind} onDismiss={() => setBanner(null)}>{banner.text}</Alert>}
      <Figures>
        <Figure label="Items" value={doc.lineCount} />
        <Figure label="Pending" value={doc.pendingLines} tone={doc.pendingLines > 0 ? 'warn' : undefined} />
        <Figure label="Total" value={`₹ ${money(doc.totalAmount)}`} />
        <Figure label="Valid until" value={fmtDate(doc.validUntil)} />
      </Figures>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span>{doc.vendor?.vendorName}</span>
        </div>
        <div className="card-body">
          <div className="form-grid detail-grid">
            <Info label="Date" value={fmtDate(doc.quotationDate)} />
            <Info label="Vendor's ref" value={doc.vendorRefNo} />
            <Info label="Valid until" value={fmtDate(doc.validUntil)} />
            <Info label="Buyer order" value={doc.order?.orderNo} />
            {doc.remarks && <Info label="Remarks" value={doc.remarks} className="span-2" />}
          </div>
        </div>
      </div>
      <div className="card">
        <TableWrap>
          <table className="data">
            <thead>
              <tr><th>Line</th><th>Item</th><th>UOM</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => (
                <tr key={l.id} className="clickable" onClick={() => navigate(`/quotations/${l.id}`)}>
                  <td className="code">{l.quotationNo}</td>
                  <td>{describe(l)}</td>
                  <td>{l.uom}</td>
                  <td className="num">{qty(l.qty)}</td>
                  <td className="num">{money(l.rateQuoted)}</td>
                  <td className="num">{money(l.amount)}</td>
                  <td><StatusBadge status={l.authorisationStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
      <Trail history={doc.history} />
      {rejecting && (
        <RejectAll what={`quotation ${doc.quotationNo}`} onCancel={() => setRejecting(false)}
          onReject={(reason) => {
            setRejecting(false);
            act(() => quotationsApi.rejectDocument(doc.id, reason), 'Every pending item rejected.');
          }} />
      )}
    </>
  );
}

// ===========================================================================
//  GRN - one delivery, one bill, several PO lines
// ===========================================================================

const blankGrnLine = () => ({ key: key(), purchaseOrderId: '', receivingQty: '', inventoryRate: '', hsnCode: '', rolls: [] });
const blankRoll = () => ({ key: key(), rollNo: '', qty: '', shade: '' });

/**
 * The receipt figures for one line, as the server works them out - the same
 * preview the posting judges by, so a line shown within tolerance is never
 * refused for tolerance on save. Debounced: it follows the typing.
 */
function useLinePreview(line) {
  const [preview, setPreview] = useState(null);
  const { purchaseOrderId, receivingQty, inventoryRate } = line;
  useEffect(() => {
    if (!purchaseOrderId) {
      setPreview(null);
      return undefined;
    }
    let live = true;
    const t = setTimeout(() => {
      grnApi
        .preview({
          purchaseOrderId,
          receivingQty: receivingQty === '' ? undefined : String(receivingQty),
          inventoryRate: inventoryRate === '' ? null : String(inventoryRate),
        })
        .then((p) => live && setPreview(p))
        .catch(() => live && setPreview(null));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [purchaseOrderId, receivingQty, inventoryRate]);
  return preview;
}

export function GrnDocumentForm() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Opened from a gate pass: one GRN for every PO line the lorry brought.
  const gatePassId = params.get('gatePass');
  const [gatePass, setGatePass] = useState(null);
  const [vendors, setVendors] = useState(null);
  const [gstRates, setGstRates] = useState([]);
  const [pos, setPos] = useState(null);
  // GRN date starts blank: the store keys the day the goods actually came in,
  // which is often not the day the receipt is entered.
  const [head, setHead] = useState({ vendorId: params.get('vendor') ?? '', billNo: '', billDate: '', invoiceNo: '', grnDate: '', gstRatePct: '', location: 'MAIN STORE', headerRemarks: '' });
  const [lines, setLines] = useState([blankGrnLine()]);
  // Each line's server preview, by line key - reported up by the line itself.
  const [previews, setPreviews] = useState({});
  const [acknowledge, setAcknowledge] = useState(false);
  const [error, setError] = useState('');
  const [badLine, setBadLine] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    vendorsApi.options().then(setVendors).catch(loadFailed(setVendors, 'vendors'));
    grnApi.gstRates().then(setGstRates).catch(loadFailed(setGstRates, 'GST rates'));
  }, []);
  useEffect(() => {
    if (!gatePassId) return;
    gpApi
      .get(gatePassId)
      .then((gp) => {
        setGatePass(gp);
        const vendorId = gp.vendorId ?? gp.purchaseOrder?.vendor?.id ?? '';
        if (vendorId) setHead((h) => ({ ...h, vendorId }));
        const poLines = gp.lines.filter((l) => l.purchaseOrderId);
        if (poLines.length) {
          setLines(
            poLines.map((l) => ({ ...blankGrnLine(), purchaseOrderId: l.purchaseOrderId, receivingQty: String(l.receivedQty ?? l.qty) })),
          );
        }
      })
      .catch((e) => setError(e.message));
  }, [gatePassId]);
  // Approved PO lines still expecting goods - this vendor's once one is
  // chosen, everybody's before that, so a receipt can start from the PO.
  useEffect(() => {
    setPos(null);
    poApi
      .options({ ...(head.vendorId ? { vendorId: head.vendorId } : {}), approvedOnly: 'true', openOnly: 'true' })
      .then(setPos)
      .catch(loadFailed(setPos, 'pos'));
  }, [head.vendorId]);

  const poById = useMemo(() => new Map((pos ?? []).map((p) => [p.id, p])), [pos]);
  const setH = (k) => (e) => setHead((h) => ({ ...h, [k]: e.target.value }));
  const setLine = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const setPreview = useCallback((k, p) => setPreviews((m) => (m[k] === p ? m : { ...m, [k]: p })), []);
  const rollTotal = (l) => l.rolls.reduce((a, r) => a + (Number(r.qty) || 0), 0);
  const rollsOk = (l) => l.rolls.length === 0 || Math.abs(rollTotal(l) - Number(l.receivingQty || 0)) < 0.00005;

  // An over-receipt is recorded, not refused - but never silently. The tick
  // is asked for as soon as any line goes over, and asked again whenever the
  // quantities move.
  const breaches = lines
    .map((l, i) => ({ i, l, p: previews[l.key] }))
    .filter(({ l, p }) => p?.toleranceBreached && p.purchaseOrder.id === l.purchaseOrderId);
  const qtySignature = lines.map((l) => `${l.purchaseOrderId}:${l.receivingQty}`).join('|');
  useEffect(() => setAcknowledge(false), [qtySignature]);

  const ready =
    head.vendorId && head.billNo.trim() && head.grnDate &&
    lines.every((l) => l.purchaseOrderId && Number(l.receivingQty) > 0 && rollsOk(l)) &&
    (breaches.length === 0 || acknowledge);

  function pickPo(lineKey, id) {
    const po = poById.get(id);
    // A PO picked before the vendor names the vendor. The rate and HSN start
    // as the PO's and stay editable.
    if (po && !head.vendorId) setHead((h) => ({ ...h, vendorId: po.vendor.id }));
    setLine(lineKey, { purchaseOrderId: id, inventoryRate: '', hsnCode: po?.hsnCode ?? '', rolls: [] });
  }

  async function save() {
    setBusy(true);
    setError('');
    setBadLine(null);
    try {
      const doc = await grnApi.createDocument({
        billNo: head.billNo,
        billDate: head.billDate || null,
        invoiceNo: head.invoiceNo.trim() || undefined,
        grnDate: head.grnDate,
        gstRatePct: head.gstRatePct || undefined,
        location: head.location || undefined,
        headerRemarks: head.headerRemarks || undefined,
        gatePassId: gatePassId || undefined,
        acknowledgeToleranceBreach: acknowledge || undefined,
        lines: lines.map((l) => ({
          purchaseOrderId: l.purchaseOrderId,
          receivingQty: String(l.receivingQty),
          inventoryRate: l.inventoryRate === '' ? null : String(l.inventoryRate),
          hsnCode: l.hsnCode.trim() || null,
          rolls: l.rolls.length
            ? l.rolls.map((r) => ({ rollNo: r.rollNo || null, qty: String(r.qty), shade: r.shade || undefined }))
            : undefined,
        })),
      });
      navigate(`/grns/documents/${doc.id}`);
    } catch (e) {
      setError(e.message);
      setBadLine(lineOfError(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={gatePass ? `Receive goods on ${gatePass.gatePassNo}` : 'Post a goods receipt'}
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate(gatePassId ? `/gate-passes/${gatePassId}` : '/grns')}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={save}>
              {busy ? 'Posting…' : `Post receipt (${lines.length} item${lines.length === 1 ? '' : 's'})`}
            </button>
          </>
        }
      />
      <Alert kind="error">{error}</Alert>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">Delivery</div>
        <div className="card-body">
          <div className="form-grid">
            <Field label="Vendor" required>
              <RecordSelect options={vendors ?? []} loading={vendors === null} getValue={(v) => v.id} getLabel={fmtVendor}
                placeholder="Select vendor…" value={head.vendorId}
                onChange={(e) => { setHead((h) => ({ ...h, vendorId: e.target.value })); setLines([blankGrnLine()]); setPreviews({}); }} />
            </Field>
            <Field label="Bill / challan no" required><TextInput value={head.billNo} maxLength={60} onChange={setH('billNo')} /></Field>
            <Field label="Bill date"><TextInput type="date" value={head.billDate} onChange={setH('billDate')} /></Field>
            <Field label="Invoice no" hint="The vendor's tax invoice number, if different from the bill / challan no.">
              <TextInput value={head.invoiceNo} maxLength={60} onChange={setH('invoiceNo')} />
            </Field>
            <Field label="GRN date" required><TextInput type="date" value={head.grnDate} max={today()} onChange={setH('grnDate')} /></Field>
            <Field label="GST rate">
              <EnumSelect options={gstRates.map((r) => ({ value: r.value, label: r.label }))} placeholder="No GST / unregistered"
                value={head.gstRatePct} onChange={setH('gstRatePct')} />
            </Field>
            <Field label="Into location">
              <MasterSelect listCode="StockLocation" value={head.location} currentValue={head.location} onChange={setH('location')} />
            </Field>
            <CollapsibleField className="span-2">
              <Field label="Remarks"><TextArea rows={2} value={head.headerRemarks} onChange={setH('headerRemarks')} /></Field>
            </CollapsibleField>
          </div>
        </div>
      </div>

      {lines.map((l, i) => {
        // A PO line is received once per receipt: the other lines' picks are not offered.
        const taken = new Set(lines.filter((x) => x.key !== l.key).map((x) => x.purchaseOrderId));
        return (
          <GrnLineCard
            key={l.key}
            index={i}
            line={l}
            bad={badLine === i}
            options={(pos ?? []).filter((p) => !taken.has(p.id))}
            loading={pos === null}
            showVendor={!head.vendorId}
            po={poById.get(l.purchaseOrderId)}
            canRemove={lines.length > 1}
            onRemove={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
            onPickPo={(id) => pickPo(l.key, id)}
            setLine={(patch) => setLine(l.key, patch)}
            onPreview={(p) => setPreview(l.key, p)}
            rollsOk={rollsOk(l)}
            rollTotal={rollTotal(l)}
          />
        );
      })}

      {breaches.length > 0 && (
        <Alert kind="warning">
          <strong>Over tolerance</strong> on {breaches.map(({ i }) => `item ${i + 1}`).join(', ')}.
          <label className="row" style={{ marginTop: 10, gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={acknowledge} onChange={(e) => setAcknowledge(e.target.checked)} style={{ width: 18, height: 18 }} />
            <span>I know this is over tolerance, and the goods are physically here.</span>
          </label>
        </Alert>
      )}

      <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blankGrnLine()])}>
        Add another item
      </button>
    </>
  );
}

/** One item of the receipt: its PO line, what came, and the server's check. */
function GrnLineCard({ index, line: l, bad, options, loading, showVendor, po, canRemove, onRemove, onPickPo, setLine, onPreview, rollsOk, rollTotal }) {
  const preview = useLinePreview(l);
  useEffect(() => onPreview(preview), [preview]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = preview?.purchaseOrder.id === l.purchaseOrderId ? preview : null;
  const uom = p?.purchaseOrder.uom ?? po?.uom;
  const rollTracked = p ? p.isRollTracked : Boolean(po) && !isAccessory(po) && !isStationery(po);
  return (
    <div className={`card ${bad ? 'card-bad' : ''}`} style={{ marginBottom: 12 }}>
      <div className="card-header">
        <span>Item {index + 1}</span>
        {canRemove && <button type="button" className="btn btn-sm" onClick={onRemove}>Remove</button>}
      </div>
      <div className="card-body">
        <div className="form-grid">
          <Field label="PO line" required className="span-2">
            <RecordSelect options={options} loading={loading} getValue={(x) => x.id}
              getLabel={(x) => `${x.poId}${showVendor ? ` - ${x.vendor.vendorName}` : ''} - ${describe(x)} - ${qty(x.pendingQty)} ${x.uom} pending`}
              placeholder="Select the PO line…" value={l.purchaseOrderId}
              onChange={(e) => onPickPo(e.target.value)} />
          </Field>
          <Field label={`Receiving qty${uom ? ` (${uom})` : ''}`} required
            hint={p ? `PO ${qty(p.purchaseOrder.orderQty)}, received ${qty(p.purchaseOrder.receivedQty)}` : undefined}>
            <TextInput type="number" min="0" step="any" value={l.receivingQty} onChange={(e) => setLine({ receivingQty: e.target.value })} />
          </Field>
          <Field label="Inventory rate">
            <TextInput type="number" min="0" step="any" value={l.inventoryRate}
              placeholder={po ? String(Number(po.rate)) : undefined}
              onChange={(e) => setLine({ inventoryRate: e.target.value })} />
          </Field>
          <Field label="HSN code"><TextInput value={l.hsnCode} maxLength={20} onChange={(e) => setLine({ hsnCode: e.target.value })} /></Field>
          {p && (
            <Field
              label="Item (Item Master)"
              error={p.item.exists ? undefined : 'Not in the Item Master - add it there before receiving.'}
            >
              {p.item.exists ? (
                <span>
                  <strong>{p.item.itemCode}</strong> · {p.item.description}
                  {p.item.balances.length > 0 && (
                    <span className="faint">, on hand {p.item.balances.map((b) => `${qty(b.qty)} at ${b.location}`).join(', ')}</span>
                  )}
                </span>
              ) : (
                <span>
                  {p.item.description} · <Link to="/masters/items">Item Master</Link>
                </span>
              )}
            </Field>
          )}
        </div>

        {p?.toleranceBreached && (
          <Alert kind="warning">
            Takes {p.purchaseOrder.poId} to {qty(p.cumulativeReceived)} against {qty(p.orderQty)} - {p.cumulativeVariationPctDisplay}% over,
            where {p.tolerancePct}% is allowed.
          </Alert>
        )}

        {rollTracked && (
          <div style={{ marginTop: 8 }}>
            {l.rolls.length > 0 && (
              <TableWrap>
                <table className="data">
                  <thead><tr><th>Roll no</th><th className="num">Qty</th><th>Shade</th><th /></tr></thead>
                  <tbody>
                    {l.rolls.map((r) => {
                      const setR = (patch) => setLine({ rolls: l.rolls.map((x) => (x.key === r.key ? { ...x, ...patch } : x)) });
                      return (
                        <tr key={r.key}>
                          <td><TextInput placeholder="auto" value={r.rollNo} onChange={(e) => setR({ rollNo: e.target.value })} /></td>
                          <td><TextInput type="number" min="0" step="any" value={r.qty} onChange={(e) => setR({ qty: e.target.value })} /></td>
                          <td style={{ minWidth: 160 }}><MasterSelect listCode="ColorCode" aria-label="Shade" value={r.shade} currentValue={r.shade} onChange={(e) => setR({ shade: e.target.value })} /></td>
                          <td className="actions">
                            <button type="button" className="btn btn-sm" onClick={() => setLine({ rolls: l.rolls.filter((x) => x.key !== r.key) })}>Remove</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            )}
            {!rollsOk && (
              <Alert kind="error">The rolls add up to {qty(rollTotal)}, but this item receives {qty(l.receivingQty || 0)}.</Alert>
            )}
            <span className="row" style={{ gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => setLine({ rolls: [...l.rolls, blankRoll()] })}>
                {l.rolls.length ? 'Add a roll' : 'Enter rolls'}
              </button>
              <RollImport
                onRolls={(rows) =>
                  setLine({
                    rolls: [...l.rolls.filter((r) => r.rollNo || r.qty), ...rows.map((r) => ({ ...blankRoll(), ...r }))],
                    ...(l.receivingQty === '' ? { receivingQty: rollsTotal(rows) } : {}),
                  })
                }
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function GrnDocumentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { doc, error } = useDoc(grnApi.getDocument, id);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!doc) return <div className="card"><div className="loading-row"><Spinner label="Loading receipt…" /></div></div>;
  return (
    <>
      <PageHeader
        title={<DocTitle no={doc.grnNo} />}
        actions={<button type="button" className="btn" onClick={() => navigate('/grns')}>Back to list</button>}
      />
      <Figures>
        <Figure label="Lines" value={doc.lineCount} />
        <Figure label="Rolls" value={doc.rollCount} />
        <Figure label="Goods value" value={`₹ ${money(doc.totalAmount)}`} />
        <Figure label="Invoice total" value={doc.invoiceTotal ? `₹ ${money(doc.invoiceTotal)}` : null} />
      </Figures>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span>
            {doc.vendor?.vendorName}
            {doc.billNo && <span className="faint" style={{ fontWeight: 400 }}> · bill {doc.billNo}</span>}
            {doc.invoiceNo && <span className="faint" style={{ fontWeight: 400 }}> · invoice {doc.invoiceNo}</span>}
          </span>
        </div>
        <div className="card-body">
          <div className="form-grid detail-grid">
            <Info label="GRN date" value={fmtDate(doc.grnDate)} />
            <Info label="Bill date" value={fmtDate(doc.billDate)} />
            <Info label="Location" value={doc.location} />
            <Info label="CGST / SGST / IGST" value={`${money(doc.totalCgst)} / ${money(doc.totalSgst)} / ${money(doc.totalIgst)}`} />
            {doc.remarks && <Info label="Remarks" value={doc.remarks} className="span-2" />}
          </div>
        </div>
      </div>
      <div className="card">
        <TableWrap>
          <table className="data">
            <thead>
              <tr><th>Line</th><th>PO line</th><th>Item</th><th className="num">Received</th><th className="num">Rate</th><th className="num">Amount</th><th>Tolerance</th><th /></tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => (
                <tr key={l.id} className={`clickable ${l.reversed ? 'inactive' : ''}`} onClick={() => navigate(`/grns/${l.id}`)}>
                  <td className="code">{l.grnNo}</td>
                  <td className="code">
                    <Link to={`/purchase-orders/${l.purchaseOrder?.id}`} onClick={(e) => e.stopPropagation()}>{l.purchaseOrder?.poId}</Link>
                  </td>
                  <td>{[l.item, l.purchaseOrder?.subCategory, l.purchaseOrder?.accessoriesItem, l.purchaseOrder?.colorCode].filter(Boolean).join(', ')}</td>
                  <td className="num">{qty(l.receivingQty)} {l.uom}</td>
                  <td className="num">{money(l.inventoryRate)}</td>
                  <td className="num">{money(l.amount)}</td>
                  <td>{l.toleranceBreached ? <span className="badge badge-rejected">over</span> : <span className="badge badge-approved">ok</span>}</td>
                  <td>{l.reversed ? <span className="badge badge-inactive">reversed</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
    </>
  );
}

/**
 * The one-line banner a LINE's own detail screen shows when it belongs to a
 * document with other lines, pointing back at the whole document.
 */
export function PartOfDocument({ header, to, label }) {
  const count = header?._count?.lines ?? 1;
  if (!header || count <= 1) return null;
  return (
    // Just the way back to the whole document - no sentence about it.
    <Link className="doc-parent" to={to} title={`Open the whole ${label}`}>
      ‹ {header.poNo ?? header.quotationNo ?? header.grnNo} · {count} lines
    </Link>
  );
}
