/**
 * Gate Pass detail: the pass, the document it is against, the count, and the
 * clearing.
 *
 * Clearing is the act this screen exists for, so it is a big obvious button
 * with a confirmation - the pass is what a GRN is later raised on, and a
 * cleared pass says goods physically moved.
 */

import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { gatePasses as gpApi, jobWorks as jwApi, purchaseOrders as poApi } from '../../services/erp.js';
import {
  Alert,
  CollapsibleField,
  ConfirmDialog,
  Field,
  Modal,
  PageHeader,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../components/ui.jsx';

import { Detail, DetailGrid, TraceChain } from '../shared/Detail.jsx';
import { QtyStepper } from '../../components/mobile.jsx';
import { fmtDate, fmtDateTime, fmtEnum, fmtMoney, fmtNum } from '../../utils/format.js';
import RollImport, { rollsTotal } from '../../components/RollImport.jsx';
import TableWrap from '../../components/TableWrap.jsx';

export default function GatePassDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();

  const [gp, setGp] = useState(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [allocating, setAllocating] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const canClear = can('GATE_PASS.APPROVE');
  const canAllocate = can('GATE_PASS.EDIT');
  const canDelete = can('GATE_PASS.DELETE');
  const canPrint = can('GATE_PASS.EXPORT');
  const canGrn = can('GRN.CREATE');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setGp(await gpApi.get(id));
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function doDelete() {
    setBusy(true);
    try {
      await gpApi.remove(id);
      navigate('/gate-passes', { replace: true });
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !gp) {
    return (
      <div className="card">
        <div className="loading-row">
          <Spinner label="Loading gate pass…" />
        </div>
      </div>
    );
  }
  if (!gp) return <Alert kind="error">{banner?.text ?? 'Gate pass not found'}</Alert>;

  const { reference, editable, grns } = gp;

  return (
    <>
      <PageHeader
        title={`${gp.type === 'INWARD' ? 'Inward' : 'Outward'} Gate Pass ${gp.gatePassNo}`}
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/gate-passes')}>
              Back to list
            </button>
            {canPrint && (
              <button type="button" className="btn" onClick={() => navigate(`/print/gate-pass/${gp.id}`)}>
                Print
              </button>
            )}
            {canGrn && editable.canRaiseGrn && grns.length === 0 && (
              <button type="button" className="btn btn-primary" onClick={() => navigate(`/grns/new-document?gatePass=${gp.id}`)}>
                Make GRN
              </button>
            )}
            {canClear && editable.canReopen && (
              <button type="button" className="btn" onClick={() => setReopening(true)}>
                Reopen
              </button>
            )}
            {canDelete && editable.canDelete && (
              <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
                Delete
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

      {/*
        An unallocated pass is a delivery nobody has matched to an order yet.
        It is shown before the "not cleared" notice because it is the thing
        standing in the way: a pass cannot be cleared until it is allocated.
      */}
      {!gp.linkedDocNo && (
        <Alert kind="warning">
          <strong>Not allocated.</strong> This delivery was recorded at the gate from{' '}
          {gp.partyName}
          {gp.movementTime && ` at ${fmtDateTime(gp.movementTime)}`}, but has not been matched to a
          purchase order or job work yet. It cannot be cleared until it is.
          {canAllocate && (
            <span className="row" style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setAllocating(true)}>
                Allocate to a PO or job work
              </button>
            </span>
          )}
        </Alert>
      )}

      {gp.status === 'PENDING' && gp.linkedDocNo && (
        <Alert kind="warning">
          This pass has not been cleared. The goods have not been confirmed as counted.
          {canClear && (
            <span className="row" style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setClearing(true)}>
                Clear the pass
              </button>
            </span>
          )}
        </Alert>
      )}

      {gp.status === 'CLEARED' && (
        <Alert kind="success">
          Cleared by {gp.clearedByName ?? 'the gate'} on {fmtDateTime(gp.clearedAt)}.
        </Alert>
      )}

      {gp.variationDirection && gp.variationDirection !== 'EXACT' && (
        <Alert kind={gp.variationDirection === 'SHORT' ? 'warning' : 'info'}>
          {gp.variationDirection === 'SHORT' ? 'Short delivery' : 'Over delivery'}:{' '}
          {gp.variationPctDisplay}% variation. {gp.variationCalculation}
        </Alert>
      )}

      <TraceChain
        title="Reference document"
        chain={reference.chain}
        complete={reference.kind !== 'UNRESOLVED'}
        incompleteNote={reference.note}
        links={[
          reference.kind !== 'UNRESOLVED' && {
            label: fmtEnum(reference.kind),
            value: reference.no,
            sub: reference.party ?? undefined,
            to: reference.route ?? undefined,
          },
          { label: 'Gate Pass', value: gp.gatePassNo, sub: gp.status.toLowerCase(), current: true },
        ].filter(Boolean)}
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="value" style={{ fontSize: 18 }}>
            <StatusBadge status={gp.status} />
          </div>
          <div className="sub">{fmtEnum(gp.purpose, 'not allocated')}</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <DetailGrid>
            <Detail label="Gate Pass No" value={gp.gatePassNo} mono />
            <Detail label="Date" value={fmtDate(gp.gatePassDate)} />
            <Detail label="Type" value={gp.type === 'INWARD' ? 'Inward' : 'Outward'} />
            <Detail label="Reference" value={gp.linkedDocNo} mono />
            <Detail label="Item" value={gp.item} />
            <Detail label="Party" value={gp.vendor?.vendorName ?? gp.partyName} />
            <Detail label="UOM" value={gp.uom} />
            <Detail label="Purpose" value={fmtEnum(gp.purpose)} />
            <Detail label="Vehicle no" value={gp.vehicleNo} mono />
            <Detail label="Driver name" value={gp.driverName} />
            <Detail label="Cleared by" value={gp.clearedByName} showEmpty />
            <Detail label="Cleared at" value={gp.clearedAt ? fmtDateTime(gp.clearedAt) : null} showEmpty />
            {gp.remarks && <Detail label="Remarks" value={gp.remarks} className="span-2" />}
          </DetailGrid>
        </div>
      </div>

      {gp.lines.length > 1 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">Lines</div>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Reference</th>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th className="num">Received</th>
                  <th className="num">Variation %</th>
                </tr>
              </thead>
              <tbody>
                {gp.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.lineNo}</td>
                    <td className="code">{l.linkedDocNo}</td>
                    <td>{l.item}</td>
                    <td className="num nowrap">{fmtNum(l.qty)} {l.uom}</td>
                    <td className="num">{l.receivedQty === null ? '-' : fmtNum(l.receivedQty)}</td>
                    <td className="num">{l.receivedQty === null ? '-' : l.variationPctDisplay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}

      {grns.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">Goods received on this pass</div>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>GRN No</th>
                  <th>Date</th>
                  <th>Bill No</th>
                  <th className="num">Receiving Qty</th>
                  <th className="num">Amount</th>
                  <th>Posted</th>
                </tr>
              </thead>
              <tbody>
                {grns.map((g) => (
                  <tr className="clickable" key={g.id} onClick={() => navigate(`/grns/${g.id}`)}>
                    <td className="code">{g.grnNo}</td>
                    <td className="nowrap">{fmtDate(g.grnDate)}</td>
                    <td>{g.billNo}</td>
                    <td className="num">{fmtNum(g.receivingQty)}</td>
                    <td className="num">{fmtMoney(g.amount)}</td>
                    <td>{g.postedAt ? fmtDate(g.postedAt) : <span className="faint">not posted</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}

      {clearing && (
        <ClearDialog
          gatePass={gp}
          onCancel={() => setClearing(false)}
          onDone={async (message) => {
            setClearing(false);
            setBanner({ kind: 'success', text: message });
            await load();
          }}
        />
      )}

      {reopening && (
        <ReopenDialog
          gatePass={gp}
          onCancel={() => setReopening(false)}
          onDone={async (message) => {
            setReopening(false);
            setBanner({ kind: 'success', text: message });
            await load();
          }}
        />
      )}

      {allocating && (
        <AllocateDialog
          gatePass={gp}
          onCancel={() => setAllocating(false)}
          onDone={async (message) => {
            setAllocating(false);
            setBanner({ kind: 'success', text: message });
            await load();
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete gate pass"
          danger
          busy={busy}
          confirmLabel="Delete"
          message={`Delete ${gp.gatePassNo}? It is hidden rather than erased, and the number is never reused.`}
          onConfirm={doDelete}
          onCancel={() => setDeleting(false)}
        />
      )}
    </>
  );
}

let rollKey = 0;
const blankRoll = () => ({ key: `roll-${++rollKey}`, rollNo: '', qty: '', shade: '', dyeLot: '' });

/**
 * Allocating a delivery. Against purchase orders, allocating IS receiving:
 * the server puts the goods into stock in the same press (see allocate() in
 * gatePass.service.js), so what is asked here beyond the PO lines is only
 * what actually came in on each - and the rolls, for fabric.
 */
function AllocateDialog({ gatePass: gp, onCancel, onDone }) {
  const vendorId = gp.vendorId ?? null;
  const [options, setOptions] = useState(null);
  const [allVendors, setAllVendors] = useState(false);
  // In the order ticked: the first is line 1 of this pass, the rest further
  // lines of the same delivery.
  const [picked, setPicked] = useState([]);
  const [received, setReceived] = useState({});
  const [rolls, setRolls] = useState({});
  const [acknowledge, setAcknowledge] = useState(false);
  const [needsAck, setNeedsAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /*
   * ALLOCATION IS BY PURCHASE ORDER, PICKED FROM A LIST.
   *
   * A typed document number is a typo waiting to happen at a busy gate, so the
   * choice is the approved POs still expecting goods - from this pass's vendor
   * first, since that is who drove in - and the job work waiting to come back.
   */
  useEffect(() => {
    let live = true;
    setOptions(null);
    const byVendor = vendorId && !allVendors ? { vendorId } : {};
    Promise.all([
      poApi.options({ approvedOnly: 'true', openOnly: 'true', ...byVendor }).catch(() => []),
      jwApi.options({ pendingReturnOnly: 'true', ...byVendor }).catch(() => []),
    ]).then(([pos, jobs]) => {
      if (!live) return;
      setOptions([
        ...pos
          .filter((po) => Number(po.pendingQty) > 0)
          .map((po) => {
            const poNo = po.header?.poNo ?? po.poId;
            return {
              docNo: po.poId,
              kind: 'PO',
              pendingQty: po.pendingQty,
              uom: po.uom,
              fabric: po.item === 'Fabric',
              // Grouped by PO: who supplies it and who it is for are said once,
              // in the heading. A bulk PO is for nobody yet, so only the vendor.
              group: `PO ${poNo}`,
              party: [po.vendor?.vendorName, po.order?.buyer?.buyerName].filter(Boolean).join(', '),
              item: [po.accessoriesItem ?? po.subCategory ?? po.item, po.accessoryType, po.colorCode]
                .filter(Boolean)
                .join(' '),
              line: po.poId !== poNo ? po.poId : null,
              due: `${fmtNum(po.pendingQty)} ${po.uom} to arrive`,
            };
          }),
        ...jobs.map((j) => ({
          docNo: j.dyeIssueNo,
          kind: 'JOB_WORK',
          group: `Job work ${j.dyeIssueNo}`,
          party: j.vendor?.vendorName ?? '',
          item: [fmtEnum(j.process), j.roll?.rollNo && `roll ${j.roll.rollNo}`].filter(Boolean).join(', '),
          line: null,
          due: `${fmtNum(Math.max(0, Number(j.qty) - Number(j.receivedQty ?? 0)))} ${j.uom ?? ''} to come back`.trim(),
        })),
      ]);
    });
    return () => {
      live = false;
    };
  }, [allVendors, vendorId]);

  const byDoc = new Map((options ?? []).map((o) => [o.docNo, o]));
  const poLines = picked.map((n) => byDoc.get(n)).filter((o) => o?.kind === 'PO');
  const intoStock = gp.type === 'INWARD' && poLines.length > 0;
  const qtyOf = (o) => received[o.docNo] ?? String(Number(o.pendingQty));
  // Every row on screen, typed or imported; a row with neither a roll number
  // nor a quantity is an unfilled "Add a roll" and is not sent.
  const rowsOf = (o) => rolls[o.docNo] ?? [];
  const rollsOf = (o) => rowsOf(o).filter((r) => String(r.rollNo).trim() || String(r.qty).trim());
  const rollsOk = (o) =>
    !rollsOf(o).length ||
    (rollsOf(o).every((r) => Number(r.qty) > 0) &&
      Math.abs(Number(rollsTotal(rollsOf(o))) - Number(qtyOf(o) || 0)) < 0.00005);

  /** Replace a line's roll rows; the received quantity follows their total. */
  function setRows(o, rows) {
    setRolls((m) => ({ ...m, [o.docNo]: rows }));
    const filled = rows.filter((r) => String(r.rollNo).trim() || String(r.qty).trim());
    if (filled.length) {
      setReceived((r) => ({ ...r, [o.docNo]: rollsTotal(filled.map((x) => ({ qty: Number(x.qty) || 0 }))) }));
      setAcknowledge(false);
    }
  }
  const ready =
    picked.length > 0 &&
    (!intoStock || poLines.every((o) => Number(qtyOf(o)) > 0 && rollsOk(o))) &&
    (!needsAck || acknowledge);

  function toggle(docNos, on) {
    setPicked((ds) => (on ? [...ds, ...docNos.filter((n) => !ds.includes(n))] : ds.filter((x) => !docNos.includes(x))));
  }

  async function go() {
    setBusy(true);
    setError('');
    try {
      const [first, ...rest] = picked;
      const res = await gpApi.allocate(gp.id, {
        linkedDocNo: first,
        alsoLinkedDocNos: rest,
        received: intoStock
          ? poLines.map((o) => ({
              linkedDocNo: o.docNo,
              qty: String(qtyOf(o)),
              rolls: rollsOf(o).length
                ? rollsOf(o).map((r) => ({
                    rollNo: String(r.rollNo).trim() || null,
                    qty: String(r.qty),
                    shade: String(r.shade ?? '').trim() || undefined,
                    dyeLot: String(r.dyeLot ?? '').trim() || undefined,
                  }))
                : undefined,
            }))
          : undefined,
        acknowledgeToleranceBreach: acknowledge || undefined,
      });
      onDone(
        res.receipt
          ? `${gp.gatePassNo} allocated to ${picked.join(', ')} and taken into stock (${res.receipt.grnNo}).`
          : `${gp.gatePassNo} allocated to ${picked.join(', ')}.`,
      );
    } catch (e) {
      setError(e.message);
      if (e?.details?.requiresAcknowledgement || /tolerance|over-receipt/i.test(e.message)) setNeedsAck(true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Allocate ${gp.gatePassNo}`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={go}>
            {busy ? 'Allocating…' : picked.length > 1 ? `Allocate ${picked.length} lines` : 'Allocate'}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <Alert kind="error">{error}</Alert>
        {needsAck && (
          <Alert kind="warning">
            <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={acknowledge} onChange={(e) => setAcknowledge(e.target.checked)} style={{ width: 18, height: 18 }} />
              <span>I know this is over tolerance, and the goods are physically here.</span>
            </label>
          </Alert>
        )}

        <div className="fieldset-title" style={{ marginTop: 0 }}>
          PO or job work <span style={{ color: 'var(--danger)' }}>*</span>
        </div>
        {options === null ? (
          <Spinner label="Loading…" />
        ) : (
          <AllocationList options={options} picked={picked} onToggle={toggle} />
        )}
        {vendorId && (
          <label className="row" style={{ gap: 6, fontSize: 12.5, marginTop: -6, marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={allVendors}
              onChange={(e) => {
                setAllVendors(e.target.checked);
                setPicked([]);
              }}
            />
            Show all vendors
          </label>
        )}
        {options && options.length === 0 && (
          <Alert kind="warning">
            No approved PO or open job work is waiting for goods
            {vendorId && !allVendors ? ' from this vendor' : ''}.
          </Alert>
        )}

        {intoStock && (
          <>
            <div className="fieldset-title">Received</div>
            {poLines.map((o) => (
              <div key={o.docNo} style={{ marginTop: 6 }}>
                <QtyStepper
                  value={qtyOf(o)}
                  onChange={(v) => {
                    setReceived((r) => ({ ...r, [o.docNo]: v }));
                    setAcknowledge(false);
                  }}
                  uom={o.uom}
                  label={`${o.docNo}, ${o.item || '-'} (${fmtNum(o.pendingQty)} ${o.uom} due)`}
                />
                {o.fabric && (
                  <div style={{ marginTop: 6 }}>
                    {rowsOf(o).length > 0 && (
                      <TableWrap>
                        <table className="data">
                          <thead>
                            <tr><th>Roll no</th><th className="num">Qty</th><th>Shade</th><th>Dye lot</th><th /></tr>
                          </thead>
                          <tbody>
                            {rowsOf(o).map((r) => {
                              const setR = (patch) =>
                                setRows(o, rowsOf(o).map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
                              return (
                                <tr key={r.key}>
                                  <td><TextInput aria-label="Roll no" placeholder="auto" value={r.rollNo} onChange={(e) => setR({ rollNo: e.target.value })} /></td>
                                  <td><TextInput aria-label="Qty" type="number" min="0" step="any" value={r.qty} onChange={(e) => setR({ qty: e.target.value })} /></td>
                                  <td><TextInput aria-label="Shade" value={r.shade} maxLength={20} onChange={(e) => setR({ shade: e.target.value })} /></td>
                                  <td><TextInput aria-label="Dye lot" value={r.dyeLot} maxLength={40} onChange={(e) => setR({ dyeLot: e.target.value })} /></td>
                                  <td className="actions">
                                    <button type="button" className="btn btn-sm" onClick={() => setRows(o, rowsOf(o).filter((x) => x.key !== r.key))}>
                                      Remove
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </TableWrap>
                    )}
                    <span className="row" style={{ gap: 8, fontSize: 12.5 }}>
                      <button type="button" className="btn btn-sm" onClick={() => setRows(o, [...rowsOf(o), blankRoll()])}>
                        {rowsOf(o).length ? 'Add a roll' : 'Enter rolls'}
                      </button>
                      <RollImport
                        onRolls={(rows) => setRows(o, [...rollsOf(o), ...rows.map((x) => ({ ...blankRoll(), ...x, qty: String(x.qty) }))])}
                      />
                      {rollsOf(o).length > 0 && (
                        <span className={rollsOk(o) ? 'faint' : ''} style={rollsOk(o) ? undefined : { color: 'var(--danger)' }}>
                          {rollsOf(o).length} roll(s), {fmtNum(rollsTotal(rollsOf(o).map((x) => ({ qty: Number(x.qty) || 0 }))))} {o.uom}
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * What a delivery can be allocated to, one block per PO: the PO, its vendor
 * and its buyer once in the heading, then each line still to arrive with how
 * much. Ticking the heading ticks every line of that PO.
 */
function AllocationList({ options, picked, onToggle }) {
  const groups = [];
  for (const o of options) {
    const g = groups.find((x) => x.group === o.group);
    if (g) g.items.push(o);
    else groups.push({ group: o.group, party: o.party, items: [o] });
  }
  const row = { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', margin: 0 };
  return (
    <div className="card" style={{ maxHeight: 320, overflowY: 'auto', padding: '6px 12px', marginBottom: 12 }}>
      {groups.map((g) => {
        const docNos = g.items.map((i) => i.docNo);
        const all = docNos.every((n) => picked.includes(n));
        return (
          <div key={g.group} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <label style={{ ...row, fontWeight: 600, fontSize: 13.5 }}>
              <input type="checkbox" checked={all} onChange={(e) => onToggle(docNos, e.target.checked)} />
              <span>
                {g.group}
                {g.party && <span className="faint" style={{ fontWeight: 400 }}>, {g.party}</span>}
              </span>
            </label>
            {g.items.map((i) => (
              <label key={i.docNo} style={{ ...row, padding: '5px 0 0 24px', fontSize: 13, fontWeight: 400 }}>
                <input type="checkbox" checked={picked.includes(i.docNo)} onChange={(e) => onToggle([i.docNo], e.target.checked)} />
                <span style={{ flex: 1 }}>
                  {i.item || '-'}
                  {i.line && <span className="faint code" style={{ marginLeft: 6, fontSize: 11.5 }}>{i.line}</span>}
                </span>
                <span className="faint" style={{ whiteSpace: 'nowrap' }}>{i.due}</span>
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** The count at the gate. The variation follows from it, on the server. */
function ClearDialog({ gatePass, onCancel, onDone }) {
  const [receivedQty, setReceivedQty] = useState(String(gatePass.qty));
  // Further lines of the same delivery, each counted on its own.
  const extras = gatePass.lines.slice(1);
  const [counts, setCounts] = useState(() => Object.fromEntries(extras.map((l) => [l.lineNo, String(l.qty)])));
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go() {
    setBusy(true);
    setError('');
    try {
      const cleared = await gpApi.clear(gatePass.id, {
        receivedQty: String(receivedQty),
        lines: extras.length ? extras.map((l) => ({ lineNo: l.lineNo, receivedQty: String(counts[l.lineNo]) })) : undefined,
        remarks: remarks || undefined,
      });
      onDone(
        extras.length
          ? `${gatePass.gatePassNo} cleared.`
          : `${gatePass.gatePassNo} cleared at ${fmtNum(cleared.receivedQty)} ${gatePass.uom}` +
              (cleared.variationDirection !== 'EXACT'
                ? `, ${cleared.variationPctDisplay}% ${cleared.variationDirection.toLowerCase()}.`
                : '.'),
      );
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Clear ${gatePass.gatePassNo}`}
      size="narrow"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={go}
            disabled={
              busy ||
              [receivedQty, ...extras.map((l) => counts[l.lineNo])].some((q) => q === '' || Number(q) < 0)
            }
          >
            {busy ? 'Clearing…' : 'Clear the pass'}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <Alert kind="error">{error}</Alert>
        {extras.length === 0 ? (
          <>
            <p style={{ marginTop: 0 }}>
              The document says <strong>{fmtNum(gatePass.qty)} {gatePass.uom}</strong>. Enter what was
              actually counted; the variation is worked out from the two.
            </p>
            <QtyStepper
              value={receivedQty}
              onChange={setReceivedQty}
              uom={gatePass.uom}
              label="Received Qty"
              max={gatePass.qty}
            />
          </>
        ) : (
          <>
            <QtyStepper
              value={receivedQty}
              onChange={setReceivedQty}
              uom={gatePass.uom}
              label={`${gatePass.item} (${fmtNum(gatePass.qty)} ${gatePass.uom})`}
              max={gatePass.qty}
            />
            {extras.map((l) => (
              <QtyStepper
                key={l.lineNo}
                value={counts[l.lineNo]}
                onChange={(v) => setCounts((c) => ({ ...c, [l.lineNo]: v }))}
                uom={l.uom}
                label={`${l.item} (${fmtNum(l.qty)} ${l.uom})`}
                max={l.qty}
              />
            ))}
          </>
        )}
        <CollapsibleField className="span-2">
          <Field label="Remarks">
            <TextArea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </CollapsibleField>
      </div>
    </Modal>
  );
}

function ReopenDialog({ gatePass, onCancel, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go() {
    setBusy(true);
    setError('');
    try {
      await gpApi.reopen(gatePass.id, reason);
      onDone(`${gatePass.gatePassNo} reopened.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Reopen ${gatePass.gatePassNo}`}
      size="narrow"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={go}
            disabled={busy || reason.trim().length < 3}
          >
            {busy ? 'Working…' : 'Reopen'}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <Alert kind="error">{error}</Alert>
        <p style={{ marginTop: 0 }}>
          A cleared pass records goods that crossed the gate. Reopening it says that record was
          wrong.
        </p>
        <Field label="Reason" required>
          <TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
