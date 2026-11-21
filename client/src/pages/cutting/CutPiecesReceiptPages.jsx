/**
 * Cut Pieces Receipt — pieces counted in from the cutting department.
 *
 * ---------------------------------------------------------------------------
 *  WHERE IT SITS
 *
 *      Fabric Issue  ->  cut on the floor  ->  CUT PIECES RECEIPT  ->  Cutting Issue
 *
 *  The cutting master hands over good pieces, rejected pieces and handles;
 *  the store counts them in here. The figure the store keeper wants is
 *  "pieces in hand" — good pieces received for the order, less what Cutting
 *  Issues have already sent to stitching — so it is shown on the form while
 *  the receipt is being keyed, and on every receipt afterwards.
 * ---------------------------------------------------------------------------
 */

import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useResourceList } from '../../hooks/useResourceList.js';
import {
  cutPiecesReceipts as cprApi,
  employees as employeesApi,
  fabricIssues as fiApi,
  orders as ordersApi,
  styles as stylesApi,
} from '../../services/erp.js';
import {
  Alert,
  CollapsibleField,
  ConfirmDialog,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Pagination,
  RecordSelect,
  SortableTh,
  Spinner,
  TextArea,
  TextInput,
  ClearFilters,
} from '../../components/ui.jsx';
import { Detail, DetailGrid, DocTitle, Figure, Figures } from '../shared/Detail.jsx';
import { fmtDate, fmtDateTime, fmtNum, fmtOrder, toDateInput, todayInput } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';
import { ExportButton } from '../../components/dataTransfer.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import { inDepartment } from '../../utils/employees.js';
import DateRangeFilter from '../../components/DateRangeFilter.jsx';

const rowsOf = (r) => (Array.isArray(r) ? r : (r?.rows ?? []));

/**
 * C6 - the fabric equation's six boxes, received first, stated per roll:
 *     received = consumed + returned + remnants + wastage + damaged
 */
const FABRIC_FIELDS = [
  ['issuedQty', 'Received', 'Fabric received on the floor from this roll.'],
  ['consumedQty', 'Consumed', 'Cut into panels.'],
  ['remainderQty', 'Returned', 'Remainder returned to store - goes back on the same roll it came off.'],
  ['wastageQty', 'Wastage', 'Offcuts and rejects. Stated, never inferred.'],
  ['fabricDamageQty', 'Damaged', 'Damage recorded separately from normal wastage.'],
];

/*
 * Remnants are no longer entered, but older receipts carry them: they stay in
 * the equation and are sent back unchanged, so editing one still balances.
 */
const REMNANT_FIELD = ['remnantQty', 'Remnants', 'End-bits booked as a remnant roll.'];
const FABRIC_KEYS = [...FABRIC_FIELDS.map(([k]) => k), REMNANT_FIELD[0]];

let rollKeySeq = 0;
const blankRoll = () => ({
  key: ++rollKeySeq,
  fabricIssueId: '',
  pcsCut: '',
  ...Object.fromEntries(FABRIC_KEYS.map((k) => [k, ''])),
});

const norm = (s) => (s ?? '').trim().toLowerCase();

/** One roll's equation: what it took, and by how much it fails to balance. */
function reconcileRoll(r) {
  const n = (k) => Number(r[k] || 0);
  const issued = n('issuedQty');
  const accounted = FABRIC_KEYS.slice(1).reduce((a, k) => a + n(k), 0);
  const difference = Number((issued - accounted).toFixed(4));
  const entered = Boolean(r.fabricIssueId) || r.pcsCut !== '' || FABRIC_KEYS.some((k) => r[k] !== '');
  // Received fills itself from the issue, so a row only counts as being
  // worked on - and can be shown as wrong - once its breakdown is typed into.
  const started = r.pcsCut !== '' || FABRIC_KEYS.slice(1).some((k) => r[k] !== '');
  return {
    entered,
    started,
    issued,
    difference,
    balances: issued > 0 && difference === 0,
    ok: !entered || (issued > 0 && difference === 0 && Boolean(r.fabricIssueId)),
  };
}

// ===========================================================================
//  LIST
// ===========================================================================

export function CutPiecesReceiptList() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const list = useResourceList((params) => cprApi.list(params), {
    defaultSort: 'receiptDate',
    defaultDir: 'desc',
    initialFilters: { orderId: '', dateFrom: '', dateTo: '' },
  });

  const [orderOptions, setOrderOptions] = useState([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    ordersApi.options().then(setOrderOptions).catch(loadFailed(setOrderOptions, 'orders'));
  }, []);

  return (
    <>
      <PageHeader
        title="Cut pieces receipts"
        actions={
          <>
            <ExportButton dataset="cut-pieces-receipts" params={list.query} rowCount={list.meta.total} />
            {can('CUT_PIECES_RECEIPT.CREATE') && (
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                Receive cut pieces
              </button>
            )}
          </>
        }
      />

      <div className="filter-row">
        <div className="grow">
          <Field label="Search">
            <TextInput
              value={list.search}
              onChange={(e) => list.setSearch(e.target.value)}
              placeholder="Receipt no, order, style, cutting master, color, lot"
            />
          </Field>
        </div>
        <Field label="Order">
          <RecordSelect
            value={list.filters.orderId}
            onChange={(e) => list.setFilter('orderId', e.target.value)}
            options={orderOptions}
            getValue={(o) => o.id}
            getLabel={fmtOrder}
            placeholder="All orders"
          />
        </Field>
        <DateRangeFilter filters={list.filters} setFilter={list.setFilter} />
        <ClearFilters list={list} />
      </div>

      {list.error && <Alert kind="error">{list.error.message ?? String(list.error)}</Alert>}
      {list.loading ? (
        <Spinner label="Loading receipts" />
      ) : list.rows.length === 0 ? (
        <EmptyState
          title="No cut pieces received yet"
          message="When the cutting department hands over cut pieces, count them in here."
        />
      ) : (
        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <SortableTh field="receiptNo" label="Receipt" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <SortableTh field="receiptDate" label="Date" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <th>Order</th>
                <th>Style</th>
                <th>Cutting master</th>
                <th>Color</th>
                <SortableTh field="pcsReceived" label="Good pcs" className="num" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <th className="num">Rejected</th>
                <th className="num">Handles</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => navigate(`/cut-pieces-receipts/${r.id}`)}>
                  <td className="code">{r.receiptNo}</td>
                  <td className="nowrap">{fmtDate(r.receiptDate)}</td>
                  <td>{r.order?.orderNo ?? '-'}</td>
                  <td>{r.style?.styleNo ?? '-'}</td>
                  <td>{r.cuttingMasterName}</td>
                  <td>{r.colorCode ?? '-'}</td>
                  <td className="num"><strong>{fmtNum(r.pcsReceived)}</strong></td>
                  <td className="num">{fmtNum(r.pcsRejected)}</td>
                  <td className="num">{fmtNum(r.handlesReceived)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      <Pagination
        meta={list.meta}
        page={list.page}
        pageSize={list.pageSize}
        onPage={list.setPage}
        onPageSize={list.setPageSize}
      />

      {creating && (
        <ReceiptModal
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false);
            navigate(`/cut-pieces-receipts/${saved.id}`);
          }}
        />
      )}
    </>
  );
}

// ===========================================================================
//  DETAIL
// ===========================================================================

export function CutPiecesReceiptDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();

  const [row, setRow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRow(await cprApi.get(id));
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !row) return <Spinner label="Loading receipt…" />;
  if (!row) return <Alert kind="error">{banner?.text ?? 'Receipt not found'}</Alert>;

  async function remove() {
    setBusy(true);
    try {
      await cprApi.remove(row.id);
      navigate('/cut-pieces-receipts');
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
      setDeleting(false);
      setBusy(false);
    }
  }

  const s = row.summary ?? {};

  return (
    <>
      <PageHeader
        title={<DocTitle no={row.receiptNo} badge={row.stockPostedAt ? 'Posted' : null} badgeKind="approved" />}
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/cut-pieces-receipts')}>
              Back to list
            </button>
            {/* Not once its fabric has come off the cutting floor: the ledger
                entries would be left with no document behind them. */}
            {can('CUT_PIECES_RECEIPT.DELETE') && !row.stockPostedAt && (
              <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
                Delete
              </button>
            )}
            {can('CUT_PIECES_RECEIPT.EDIT') && (
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                Edit
              </button>
            )}
          </>
        }
      />

      {banner && (
        <Alert kind={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Alert>
      )}

      <Figures>
        <Figure label="Good pieces" value={fmtNum(row.pcsReceived)} unit="pcs" />
        <Figure
          label="Rejected"
          value={fmtNum(row.pcsRejected)}
          unit="pcs"
          tone={Number(row.pcsRejected) > 0 ? 'warn' : undefined}
        />
        <Figure label="Handles" value={fmtNum(row.handlesReceived)} />
        {row.panelsReceived != null && <Figure label="Panels" value={fmtNum(row.panelsReceived)} />}
      </Figures>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">Received from cutting</div>
        <div className="card-body">
          <DetailGrid>
            <Detail label="Date" value={fmtDate(row.receiptDate)} />
            <Detail
              label="Order"
              value={row.order ? <Link to={`/orders/${row.order.id}`}>{row.order.orderNo}</Link> : '-'}
              sub={row.order?.buyer?.buyerName}
            />
            <Detail label="Style" value={row.style?.styleNo} mono />
            <Detail label="Cutting master" value={row.cuttingMasterName} sub={row.cuttingMaster?.empId} />
            <Detail label="Color" value={row.colorCode} />
            <Detail label="Lot No" value={row.lotNo} />
            {row.panelsReceived != null && <Detail label="Panels per bag" value={row.panelsPerBag} />}
            <Detail label="Received by" value={row.receivedByName} sub={fmtDateTime(row.createdAt)} />
            {row.remarks && <Detail label="Remarks" value={row.remarks} className="span-2" />}
          </DetailGrid>
        </div>
      </div>

      <FabricCard row={row} />

      {Array.isArray(row.panelBreakdown) && row.panelBreakdown.length > 0 && (
        <PanelBreakdown breakdown={row.panelBreakdown} />
      )}

      <InHandCard summary={s} title={`Cut pieces for ${row.order?.orderNo ?? 'this order'} / ${row.style?.styleNo ?? ''}`} />

      {editing && (
        <ReceiptModal
          existing={row}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            setBanner({ kind: 'success', text: `${row.receiptNo} updated.` });
            await load();
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete ${row.receiptNo}?`}
          message="The receipt is removed from the register and from the pieces-in-hand total. The audit trail keeps a record of it."
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(false)}
        />
      )}
    </>
  );
}

/** Panel by panel, as multiplied and frozen on the receipt. */
export function PanelBreakdown({ breakdown, title = 'Panels counted in' }) {
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-header">{title}</div>
      <div className="card-body">
        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <th>Panel</th>
                <th className="num">Per bag</th>
                <th className="num">Pieces</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map((p, i) => (
                <tr key={`${p.name}-${i}`}>
                  <td>{p.name}</td>
                  <td className="num">{p.piecesPerBag}</td>
                  <td className="num">{fmtNum(p.pieces)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
    </div>
  );
}

/** Received from cutting, issued to stitching, and what is left in hand. */
/**
 * The cloth these pieces were cut from, roll by roll, and where every metre of
 * it went. Posted figures are fixed: they are what the stock ledger already says.
 */
function FabricCard({ row }) {
  const rolls = row.rolls ?? [];
  const uoms = [...new Set(rolls.map((r) => r.fabricUom ?? 'Mtrs'))];
  const carries = rolls.length > 0;
  // Remnants are shown only on an older receipt that recorded some, pieces
  // cut only once a receipt carries them.
  let detailFields = rolls.some((r) => Number(r.remnantQty) > 0)
    ? [...FABRIC_FIELDS.slice(0, 3), REMNANT_FIELD, ...FABRIC_FIELDS.slice(3)]
    : FABRIC_FIELDS;
  if (rolls.some((r) => r.pcsCut != null)) {
    detailFields = [detailFields[0], ['pcsCut', 'Pieces cut', 'Pieces cut from this roll.'], ...detailFields.slice(1)];
  }
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-header">
        <span>Fabric used</span>
        {row.stockPostedAt && (
          <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
            taken off the cutting floor {fmtDateTime(row.stockPostedAt)}
          </span>
        )}
      </div>
      <div className="card-body">
        {!carries ? (
          <p className="muted" style={{ margin: 0 }}>
            No fabric recorded.
          </p>
        ) : (
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fabric issue</th>
                  <th>Roll</th>
                  <th>UOM</th>
                  {detailFields.map(([k, label, hint]) => (
                    <th key={k} className="num" title={hint}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rolls.map((r) => (
                  <tr key={r.lineNo}>
                    <td>{r.lineNo}</td>
                    <td className="code">{r.fabricIssue?.issueNo ?? '-'}</td>
                    <td className="code">{r.fabricIssue?.roll?.rollNo ?? '-'}</td>
                    <td>{r.fabricUom}</td>
                    {detailFields.map(([k]) => (
                      <td key={k} className="num">
                        {k === 'pcsCut' && r.pcsCut == null ? '-' : fmtNum(r[k])}
                        {k === 'remnantQty' && r.remnantRollNo && (
                          <div className="faint" style={{ fontSize: 12 }}>as {r.remnantRollNo}</div>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {/* A total only adds up when every roll is in one unit. */}
              {rolls.length > 1 && uoms.length === 1 && (
                <tfoot>
                  <tr>
                    <td colSpan={3}><strong>{rolls.length} rolls</strong></td>
                    <td>{uoms[0]}</td>
                    {detailFields.map(([k]) => (
                      <td key={k} className="num"><strong>{fmtNum(row.fabricTotals?.[k])}</strong></td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </TableWrap>
        )}
      </div>
    </div>
  );
}

function InHandCard({ summary, title }) {
  if (!summary) return null;
  const inHand = Number(summary.pcsInHand ?? 0);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-header">{title}</div>
      <div className="card-body">
        <DetailGrid>
          <Detail label="Receipts" value={fmtNum(summary.receipts)} />
          <Detail label="Good pieces received" value={fmtNum(summary.pcsReceived)} />
          <Detail label="Rejected pieces" value={fmtNum(summary.pcsRejected)} />
          <Detail label="Handles received" value={fmtNum(summary.handlesReceived)} />
          <Detail label="Issued to stitching" value={fmtNum(summary.pcsIssuedToStitching)} sub="On posted Cutting Issues" />
          <Detail
            label="Pieces in hand"
            value={<strong style={inHand < 0 ? { color: 'var(--danger, #b42318)' } : undefined}>{fmtNum(inHand)}</strong>}
            sub={inHand < 0 ? 'More issued than received - check the counts' : 'Received, not yet issued'}
          />
          <Detail
            label="Ready for stitching"
            value={<strong>{fmtNum(Math.max(0, Number(summary.pcsReadyToIssue ?? 0)))}</strong>}
          />
          {Number(summary.pcsDefective) > 0 && (
            <Detail label="Defective pieces found" value={fmtNum(summary.pcsDefective)} sub="In earlier sample checks" />
          )}
        </DetailGrid>
        <DefectSummary defects={summary.defects} />
      </div>
    </div>
  );
}

/**
 * Every defect the sample checks found, by panel and type, worst first -
 * which pieces will give trouble at stitching, before any are sewn.
 */
export function DefectSummary({ defects, title = 'Defects found before stitching' }) {
  if (!defects?.length) return null;
  return (
    <>
      <h4 style={{ margin: '16px 0 8px' }}>{title}</h4>
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>Panel</th>
              <th>Defect</th>
              <th className="num">Pieces</th>
            </tr>
          </thead>
          <tbody>
            {defects.map((d, i) => (
              <tr key={`${d.panel}-${d.defectType}-${i}`}>
                <td>{d.panel ?? 'Whole piece'}</td>
                <td>{d.defectType}</td>
                <td className="num">{fmtNum(d.qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </>
  );
}

// ===========================================================================
//  CREATE / EDIT
// ===========================================================================

function ReceiptModal({ existing, onClose, onSaved }) {
  const editing = Boolean(existing);

  const [orderOptions, setOrderOptions] = useState([]);
  const [employeeOptions, setEmployeeOptions] = useState([]);
  const [nextNo, setNextNo] = useState('');

  const [form, setForm] = useState(() => ({
    receiptDate: existing ? toDateInput(existing.receiptDate) : todayInput(),
    orderId: existing?.orderId ?? '',
    cuttingMasterId: existing?.cuttingMasterId ?? '',
    cuttingMasterName: existing?.cuttingMasterId ? '' : (existing?.cuttingMasterName ?? ''),
    colorCode: existing?.colorCode ?? '',
    lotNo: existing?.lotNo ?? '',
    pcsReceived: existing ? String(existing.pcsReceived) : '',
    pcsRejected: existing ? String(existing.pcsRejected) : '',
    handlesReceived: existing ? String(existing.handlesReceived) : '',
    remarks: existing?.remarks ?? '',
    // C6 - the fabric the pieces were cut from, roll by roll. One blank roll
    // on a new receipt; a zero on a saved one reads as blank.
    rolls: existing?.rolls?.length
      ? existing.rolls.map((r) => ({
          key: ++rollKeySeq,
          fabricIssueId: r.fabricIssueId ?? '',
          pcsCut: r.pcsCut != null ? String(Number(r.pcsCut)) : '',
          ...Object.fromEntries(FABRIC_KEYS.map((k) => [k, Number(r[k]) > 0 ? String(r[k]) : ''])),
        }))
      : [blankRoll()],
  }));
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setRoll = (key, patch) =>
    setForm((f) => ({ ...f, rolls: f.rolls.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const removeRoll = (key) => setForm((f) => ({ ...f, rolls: f.rolls.filter((r) => r.key !== key) }));
  const addRoll = () => setForm((f) => ({ ...f, rolls: [...f.rolls, blankRoll()] }));

  /** Once posted, the ledger already says where the cloth went: read-only. */
  const fabricPosted = Boolean(existing?.stockPostedAt);
  const [fabricIssues, setFabricIssues] = useState([]);
  /** Issues of the order not yet received elsewhere; null until known. */
  const [openIssues, setOpenIssues] = useState(null);
  const openIssueIds = openIssues ? new Set(openIssues.map((i) => i.id)) : null;

  /** The cutting master named on the form - the fabric handed to them is what comes back. */
  const masterKey = norm(
    form.cuttingMasterId
      ? employeeOptions.find((e) => e.id === form.cuttingMasterId)?.empName
      : form.cuttingMasterName,
  );
  const handedToMaster = (issue) => !masterKey || norm(issue.issuedToName) === masterKey;

  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /*
   * The style the pieces belong to - the order's - and its panel list. Where
   * it has one, the handle count is worked out from the good pieces and is
   * not typed.
   */
  const chosenOrder = orderOptions.find((o) => o.id === form.orderId);
  const styleId = chosenOrder?.styleId ?? chosenOrder?.style?.id ?? existing?.styleId ?? null;
  const [style, setStyle] = useState(null);
  useEffect(() => {
    if (!styleId) {
      setStyle(null);
      return;
    }
    stylesApi
      .get(styleId)
      .then((st) => setStyle(st ?? null))
      .catch(() => setStyle(null));
  }, [styleId]);
  const perBag = style?.panelsPerBag ?? null;

  /*
   * CONSUMED IS WHAT THE PIECES SHOULD HAVE TAKEN: pieces cut from the roll x
   * the style's average fabric per piece, where the style has one in the
   * roll's unit. Worked in ten-thousandths so it matches the server exactly.
   */
  const perPc = Number(style?.avgFabricUtilizationPerPc) > 0 ? Number(style.avgFabricUtilizationPerPc) : null;
  const perPcUom = style?.avgUtilizationUom ?? 'Mtrs';
  const derivesConsumed = (r) => {
    if (!perPc) return false;
    const uom = fabricIssues.find((x) => x.id === r.fabricIssueId)?.uom;
    return !uom || norm(uom) === norm(perPcUom);
  };
  const withConsumed = (r) => {
    if (!derivesConsumed(r)) return r;
    const pcs = Number(r.pcsCut);
    return {
      ...r,
      consumedQty: r.pcsCut === '' || !(pcs > 0) ? '' : String(Math.round(pcs * Math.round(perPc * 10000)) / 10000),
    };
  };

  useEffect(() => {
    ordersApi
      .options()
      .then((opts) => {
        // An order that has since completed still has to show on its own receipt.
        if (existing?.order && !opts.some((o) => o.id === existing.orderId)) {
          opts = [existing.order, ...opts];
        }
        setOrderOptions(opts);
      })
      .catch(loadFailed(setOrderOptions, 'orders'));
    employeesApi.options().then(setEmployeeOptions).catch(loadFailed(setEmployeeOptions, 'employees'));
    if (!editing) cprApi.nextNumber().then((r) => setNextNo(r?.receiptNo ?? '')).catch(() => {});
  }, [editing, existing]);

  // The chosen order's pieces-in-hand so far.
  useEffect(() => {
    if (!form.orderId) {
      setSummary(null);
      return;
    }
    cprApi
      .summary({ orderId: form.orderId })
      .then(setSummary)
      .catch(() => setSummary(null));
    // The fabric issued to the cutting floor for this order - posted only,
    // since an unposted issue put no cloth there.
    fiApi
      .list({ orderId: form.orderId, purpose: 'CUTTING', pageSize: 100 })
      .then((r) => setFabricIssues(rowsOf(r).filter((i) => i.posted || i.postedAt)))
      .catch(() => setFabricIssues([]));
  }, [form.orderId]);

  /*
   * WHAT WAS ISSUED COMES BACK. On a new receipt, picking the order takes the
   * colour and the cutting master from the cutting issues still open for it.
   * Only blanks are filled: a name already typed is the person's, and stays.
   */
  useEffect(() => {
    if (fabricPosted || !form.orderId) {
      setOpenIssues(null);
      return undefined;
    }
    let live = true;
    cprApi
      .openFabric({ orderId: form.orderId, ...(editing ? { excludeReceiptId: existing.id } : {}) })
      .then((open) => {
        if (!live) return;
        // Only issues not yet received may be picked on a row.
        setOpenIssues(open ?? []);
        if (editing || !open?.length) return;
        setForm((f) => {
          if (f.orderId !== form.orderId) return f;
          const handedTo = open.map((i) => i.issuedToName).find(Boolean) ?? '';
          const master = handedTo
            ? employeeOptions.find((e) => norm(e.empName) === norm(handedTo))
            : null;
          const noMaster = !f.cuttingMasterId && !f.cuttingMasterName.trim();
          return {
            ...f,
            colorCode: f.colorCode || open.find((i) => i.colorCode)?.colorCode || '',
            ...(noMaster && master ? { cuttingMasterId: master.id } : {}),
            ...(noMaster && !master && handedTo ? { cuttingMasterName: handedTo } : {}),
          };
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // employeeOptions is read for the name match; re-running on it would refill a cleared table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.orderId, editing, fabricPosted]);

  /*
   * AGAINST THE ORDER AND THE CUTTING MASTER. The fabric table holds one row
   * per cutting issue still open for the order and handed to the master named
   * on the form, received at the quantity issued. A different master refills
   * it - until a row's breakdown is typed into, after which it is the person's.
   */
  useEffect(() => {
    if (editing || fabricPosted || !openIssues) return;
    setForm((f) => {
      const untouched = f.rolls.every((r) => r.pcsCut === '' && FABRIC_KEYS.slice(1).every((k) => r[k] === ''));
      if (!untouched) return f;
      const mine = openIssues.filter(handedToMaster);
      const ids = mine.map((i) => i.id).join('|');
      if (ids === f.rolls.map((r) => r.fabricIssueId).join('|')) return f;
      return {
        ...f,
        rolls: mine.length
          ? mine.map((i) => ({ ...blankRoll(), fabricIssueId: i.id, issuedQty: String(Number(i.fabricQtyIssued)) }))
          : [blankRoll()],
      };
    });
    // handedToMaster reads masterKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openIssues, masterKey, editing, fabricPosted]);

  /*
   * C6 - the equation, checked live and per roll so the cutting master sees
   * each one balance before saving. The server checks it again, and a CHECK
   * constraint under that; this is the courtesy, not the control.
   */
  const fabric = (() => {
    const rolls = form.rolls.map(withConsumed).map((r) => ({ ...r, check: reconcileRoll(r) }));
    const entered = rolls.filter((r) => r.check.entered);
    const uoms = [...new Set(entered.map((r) => fabricIssues.find((x) => x.id === r.fabricIssueId)?.uom ?? 'Mtrs'))];
    const total = (k) => Number(entered.reduce((a, r) => a + Number(r[k] || 0), 0).toFixed(4));
    return {
      rolls,
      entered,
      // Totals only add up when every roll is in one unit.
      totals: entered.length > 1 && uoms.length === 1
        ? { uom: uoms[0], ...Object.fromEntries(['pcsCut', ...FABRIC_FIELDS.map(([k]) => k)].map((k) => [k, total(k)])) }
        : null,
      issued: entered.reduce((a, r) => a + r.check.issued, 0),
      // The first roll being worked on that does not balance, by its place in the table.
      firstBad: rolls.findIndex((r) => r.check.started && !r.check.balances),
      anyStarted: rolls.some((r) => r.check.started),
      // Blank is fine; every roll entered must balance and name its fabric issue.
      ok: rolls.every((r) => r.check.ok),
    };
  })();

  const hasCount = [form.pcsReceived, form.pcsRejected, form.handlesReceived]
    .some((v) => Number(v) > 0);
  const hasMaster = Boolean(form.cuttingMasterId || form.cuttingMasterName.trim());
  const ready = form.orderId && hasMaster && hasCount && form.pcsReceived !== '' &&
    (fabricPosted || fabric.ok);

  async function save() {
    setBusy(true);
    setError('');
    const body = {
      receiptDate: form.receiptDate,
      orderId: form.orderId,
      cuttingMasterId: form.cuttingMasterId || null,
      cuttingMasterName: form.cuttingMasterId ? undefined : form.cuttingMasterName.trim(),
      colorCode: form.colorCode || null,
      lotNo: form.lotNo || null,
      pcsReceived: String(form.pcsReceived || 0),
      pcsRejected: String(form.pcsRejected || 0),
      handlesReceived: String(form.handlesReceived || 0),
      remarks: form.remarks || null,
      // Posted fabric is not sent at all - the server would refuse a change.
      ...(fabricPosted
        ? {}
        : {
            rolls: fabric.entered.map((r) => ({
              fabricIssueId: r.fabricIssueId || null,
              pcsCut: r.pcsCut === '' ? null : String(r.pcsCut),
              ...Object.fromEntries(FABRIC_KEYS.map((k) => [k, String(r[k] || 0)])),
            })),
          }),
    };
    try {
      const saved = editing ? await cprApi.update(existing.id, body) : await cprApi.create(body);
      onSaved(saved);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? `Edit ${existing.receiptNo}` : 'Receive cut pieces from cutting'}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={save}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Save receipt'}
          </button>
        </>
      }
    >
      {error && <Alert kind="error">{error}</Alert>}
      {!editing && nextNo && <p className="hint" style={{ marginTop: 0 }}>This receipt will be numbered <strong>{nextNo}</strong>.</p>}

      <div className="form-grid">
        <Field label="Order" required>
          <RecordSelect
            value={form.orderId}
            onChange={(e) => {
              const o = orderOptions.find((x) => x.id === e.target.value);
              set({
                orderId: e.target.value,
                colorCode: form.colorCode || o?.colorCode || '',
                // Every fabric issue belongs to one order: rows naming the old
                // order's issues cannot stay, and the new order refills them.
                ...(fabricPosted || e.target.value === form.orderId ? {} : { rolls: [blankRoll()] }),
              });
            }}
            options={orderOptions}
            getValue={(o) => o.id}
            getLabel={fmtOrder}
          />
        </Field>

        <Field label="Receipt date" required>
          <TextInput type="date" value={form.receiptDate} onChange={(e) => set({ receiptDate: e.target.value })} />
        </Field>

        <Field label="Cutting master" required hint="Who handed the pieces over. Pick from Employees, or type a name below.">
          <RecordSelect
            value={form.cuttingMasterId}
            onChange={(e) => set({ cuttingMasterId: e.target.value, cuttingMasterName: '' })}
            options={inDepartment(employeeOptions, 'Cutting')}
            getValue={(emp) => emp.id}
            getLabel={(emp) => `${emp.empName}${emp.department ? ` (${emp.department})` : ''}`}
            placeholder="Select employee…"
          />
        </Field>

        {!form.cuttingMasterId && (
          <Field label="...or type the name">
            <TextInput
              value={form.cuttingMasterName}
              onChange={(e) => set({ cuttingMasterName: e.target.value })}
              placeholder="Cutting master's name"
              maxLength={120}
            />
          </Field>
        )}

        <Field label="Color">
          <TextInput value={form.colorCode} onChange={(e) => set({ colorCode: e.target.value })} maxLength={60} />
        </Field>

        <Field label="Lot / bundle No">
          <TextInput value={form.lotNo} onChange={(e) => set({ lotNo: e.target.value })} maxLength={40} />
        </Field>

        <Field label="Good pieces received" required>
          <TextInput
            type="number"
            min="0"
            step="1"
            value={form.pcsReceived}
            onChange={(e) => set({ pcsReceived: e.target.value })}
            placeholder="0"
          />
        </Field>

        <Field label="Rejected pieces" hint="Cut badly or damaged - counted, not usable.">
          <TextInput
            type="number"
            min="0"
            step="1"
            value={form.pcsRejected}
            onChange={(e) => set({ pcsRejected: e.target.value })}
            placeholder="0"
          />
        </Field>

        <Field
          label="Handles received"
          hint={perBag ? `${fmtNum(Number(form.pcsReceived || 0) * perBag.panelsPerBag)} panels` : undefined}
        >
          <TextInput
            type="number"
            min="0"
            step="1"
            value={form.handlesReceived}
            onChange={(e) => set({ handlesReceived: e.target.value })}
            placeholder="0"
          />
        </Field>

        <CollapsibleField className="span-2">
          <Field label="Remarks">
            <TextArea rows={2} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </CollapsibleField>
      </div>

      {/* --- C6: the fabric these pieces were cut from ----------------------
          Everything that came onto the cutting floor has to be accounted for:
          cut into panels, put back on the rack, kept as remnants, or thrown
          away. Saving takes it off the cutting floor in the stock ledger. */}
      <div className="fieldset-title">Fabric used for these pieces</div>
      {fabricPosted ? (
        <Alert kind="info">
          This receipt&apos;s fabric has already been taken off the cutting floor in the stock
          ledger, so it cannot be changed here. The piece counts above can still be corrected.
        </Alert>
      ) : !editing && openIssueIds && openIssueIds.size === 0 && !fabric.entered.length ? (
        // Everything issued to cutting for this order is on earlier receipts:
        // there is no cloth left to receive, only pieces.
        <Alert kind="info">All fabric issued to cutting for this order has already been received.</Alert>
      ) : (
        <>
          <p className="hint" style={{ marginTop: 0 }}>
            Leave blank if this lot&apos;s cloth is being accounted for on another receipt of the
            same cut.
          </p>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fabric issue / roll</th>
                  {FABRIC_FIELDS.map(([k, label, hint]) => (
                    <Fragment key={k}>
                      {k === 'consumedQty' && <th className="num" title="Pieces cut from this roll.">Pieces cut</th>}
                      <th
                        className="num"
                        title={k === 'consumedQty' && perPc ? `Pieces cut x ${fmtNum(perPc, { decimals: 4 })} ${perPcUom} per piece` : hint}
                      >
                        {label}
                      </th>
                    </Fragment>
                  ))}
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {fabric.rolls.map((r, i) => {
                  // An issue already on another row is not offered again - the
                  // server refuses one roll's cloth on two lines.
                  const taken = new Set(
                    form.rolls.filter((o) => o.key !== r.key && o.fabricIssueId).map((o) => o.fabricIssueId),
                  );
                  return (
                    <tr key={r.key} className={r.check.started && !r.check.ok ? 'row-bad' : ''}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {i + 1}
                        {form.rolls.length > 1 && (
                          <button type="button" className="btn btn-sm" style={{ marginLeft: 6 }}
                            aria-label={`Remove roll ${i + 1}`} title="Remove" onClick={() => removeRoll(r.key)}>
                            ✕
                          </button>
                        )}
                      </td>
                      <td style={{ minWidth: 260 }}>
                        <RecordSelect
                          aria-label="Fabric issue"
                          value={r.fabricIssueId}
                          onChange={(e) => {
                            // Received IS the fabric issued, and is not typed. The
                            // parts of it - consumed, wastage - are the cutter's to state.
                            const fi = fabricIssues.find((x) => x.id === e.target.value);
                            setRoll(r.key, {
                              fabricIssueId: e.target.value,
                              issuedQty: fi ? String(Number(fi.fabricQtyIssued)) : '',
                            });
                          }}
                          options={fabricIssues.filter(
                            (x) =>
                              x.id === r.fabricIssueId ||
                              (!taken.has(x.id) &&
                                (!openIssueIds || openIssueIds.has(x.id)) &&
                                // Handed to this master - or to nobody named, on older issues.
                                (!x.issuedToName || handedToMaster(x))),
                          )}
                          disabled={!form.orderId}
                          placeholder={
                            !form.orderId
                              ? 'Choose an order first'
                              : fabricIssues.length === 0
                                ? 'No posted fabric issue'
                                : 'Select…'
                          }
                          getValue={(x) => x.id}
                          getLabel={(x) =>
                            `${x.issueNo} - roll ${x.roll?.rollNo ?? '?'} - ${fmtNum(x.fabricQtyIssued)} ${x.uom ?? ''}`
                          }
                        />
                      </td>
                      {FABRIC_FIELDS.map(([k, label]) => {
                        // Received is the fabric issue's quantity once one is
                        // chosen; consumed is the pieces cut at the style's average.
                        const locked =
                          (k === 'issuedQty' && Boolean(r.fabricIssueId)) ||
                          (k === 'consumedQty' && derivesConsumed(r));
                        return (
                          <Fragment key={k}>
                            {k === 'consumedQty' && (
                              <td className="num" style={{ minWidth: 90 }}>
                                <TextInput
                                  type="number"
                                  min="0"
                                  step="1"
                                  aria-label={`Pieces cut, roll ${i + 1}`}
                                  value={r.pcsCut}
                                  onChange={(e) => setRoll(r.key, { pcsCut: e.target.value })}
                                />
                              </td>
                            )}
                            <td className="num" style={{ minWidth: 90 }}>
                              <TextInput
                                type="number"
                                min="0"
                                step="0.0001"
                                aria-label={`${label}, roll ${i + 1}`}
                                value={r[k]}
                                readOnly={locked}
                                disabled={locked}
                                onChange={(e) => setRoll(r.key, { [k]: e.target.value })}
                              />
                            </td>
                          </Fragment>
                        );
                      })}
                      <td className="num nowrap">
                        {/* Four places, as the inputs take: at two, a 0.001 gap
                            read "0" on a roll that still would not save. */}
                        {!r.check.entered
                          ? '-'
                          : r.check.balances
                            ? '✓'
                            : fmtNum(r.check.difference, { decimals: 4 })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {fabric.totals && (
                <tfoot>
                  <tr>
                    <td colSpan={2}>
                      <strong>{fabric.entered.length} rolls</strong> <span className="faint">{fabric.totals.uom}</span>
                    </td>
                    {FABRIC_FIELDS.map(([k]) => (
                      <Fragment key={k}>
                        {k === 'consumedQty' && <td className="num"><strong>{fmtNum(fabric.totals.pcsCut)}</strong></td>}
                        <td className="num"><strong>{fmtNum(fabric.totals[k])}</strong></td>
                      </Fragment>
                    ))}
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </TableWrap>
          <button type="button" className="btn" disabled={!form.orderId} onClick={addRoll}>
            Add another roll
          </button>
          {fabric.anyStarted && (() => {
            const bad = fabric.firstBad >= 0 ? fabric.rolls[fabric.firstBad] : null;
            const which = fabric.rolls.length > 1 ? `Roll ${fabric.firstBad + 1}` : 'The roll';
            return (
              <Alert kind={fabric.ok ? 'success' : 'error'}>
                {!bad
                  ? fabric.ok
                    ? `Reconciles: ${fmtNum(fabric.issued)} received from ` +
                      `${fabric.entered.length} roll${fabric.entered.length === 1 ? '' : 's'} is fully accounted for.`
                    : fabric.rolls.some((r) => r.check.entered && !r.check.started)
                      ? `Roll ${fabric.rolls.findIndex((r) => r.check.entered && !r.check.started) + 1}: ` +
                        'enter how its fabric was used.'
                      : 'Choose the fabric issue each roll came from.'
                  : bad.check.issued <= 0
                    ? `${which}: enter the fabric received on the floor - the other figures are parts of it.`
                    : `${which} does not reconcile: ${fmtNum(Math.abs(bad.check.difference), { decimals: 4 })} ` +
                      `${bad.check.difference > 0 ? 'unaccounted for - enter the wastage' : 'more than was received'}.`}
              </Alert>
            );
          })()}
        </>
      )}

      {summary && (
        <p className="hint">
          So far for this order: <strong>{fmtNum(summary.pcsReceived)}</strong> good pieces received,{' '}
          <strong>{fmtNum(summary.pcsIssuedToStitching)}</strong> issued to stitching,{' '}
          <strong>{fmtNum(summary.pcsInHand)}</strong> in hand
          {editing ? ' (including this receipt as it was saved).' : '.'}
        </p>
      )}
    </Modal>
  );
}
