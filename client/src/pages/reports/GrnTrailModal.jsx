/**
 * One GRN, opened from a row of the GRN Audit Trail, the Fabric Stage-wise
 * report or Fabric Mapping: what came in on it, then its trail in short - one
 * step per stage, with the dates, quantity and loss. The documents behind a
 * step are on the registers; this is the overview.
 *
 * Everything arrives worked out from the server (grnTrail() in
 * reports.fabricTrail.js).
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { reports as reportsApi } from '../../services/erp.js';
import { Alert, Modal, Spinner } from '../../components/ui.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import { fmtDate, fmtNum } from '../../utils/format.js';

/** Fabric per piece, e.g. "0.3601 Mtrs/pc". */
const perPiece = (v, uom) => `${fmtNum(v, { decimals: 4 })} ${uom || ''}/pc`.replace(' /pc', '/pc');
const qtyText = (qty, uom) => `${fmtNum(qty)}${uom && uom !== 'Pcs' ? ` ${uom}` : ' pcs'}`;

function when(step) {
  const from = fmtDate(step.from);
  if (!step.to) return `Since ${from}`;
  const to = fmtDate(step.to);
  return to === from ? from : `${from} – ${to}`;
}

export default function GrnTrailModal({ id, onClose }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    reportsApi
      .grnTrail(id)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [id]);

  const grn = data?.grn;
  const received = data?.received.flatMap((line) =>
    line.lots.length
      ? line.lots.map((l, i) => ({ key: `${line.id}-${i}`, line, ...l }))
      : [{ key: line.id, line, colour: null, lot: null, rolls: 0, qty: line.qty, uom: line.uom }],
  );

  return (
    <Modal
      title={grn ? grn.grnNo : 'GRN'}
      size="wide"
      onClose={onClose}
      footer={
        grn && (
          <button type="button" className="btn" onClick={() => navigate(`/grns/${grn.lineId}`)}>
            Open GRN
          </button>
        )
      }
    >
      <div className="modal-body">
        {error && <Alert kind="error">{error}</Alert>}
        {!data && !error && <Spinner label="Loading GRN..." />}

        {data && (
          <>
            <div className="form-grid detail-grid">
              <Info label="Received">{fmtDate(grn.grnDate)}</Info>
              <Info label="Vendor">{grn.vendor}</Info>
              <Info label="Bill no">{grn.billNo}</Info>
              <Info label="Location">{grn.location}</Info>
            </div>

            <h3 className="scs-docs-title">What came in</h3>
            <TableWrap>
              <table className="data">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Color</th>
                    <th>Lot</th>
                    <th className="num">Rolls</th>
                    <th className="num">Quantity</th>
                    <th className="num">In hand</th>
                  </tr>
                </thead>
                <tbody>
                  {received.map((r) => (
                    <tr key={r.key} className="clickable" onClick={() => navigate(`/grns/${r.line.id}`)}>
                      <td>{r.line.item}</td>
                      <td>{r.colour || <span className="faint">-</span>}</td>
                      <td>{r.lot || <span className="faint">-</span>}</td>
                      <td className="num">{r.rolls || <span className="faint">-</span>}</td>
                      <td className="num nowrap">{qtyText(r.qty, r.uom)}</td>
                      <td className="num nowrap">
                        {r.balance != null ? qtyText(r.balance, r.uom) : <span className="faint">-</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>

            {data.issueRegister && (
              <>
                <h3 className="scs-docs-title">Issue register</h3>
                <IssueRegister rows={data.issueRegister} onOpen={navigate} />
              </>
            )}

            {data.styleTrails ? (
              <>
                <h3 className="scs-docs-title">Fabric</h3>
                <TrailSteps steps={data.fabricTrail} />
                {data.styleTrails.map((st) => (
                  <section key={`${st.orderNo}|${st.styleNo}`}>
                    <h3 className="scs-docs-title">
                      {st.styleNo}
                      <span className="faint"> · {st.orderNo}</span>
                    </h3>
                    <TrailSteps steps={st.trail} />
                  </section>
                ))}
              </>
            ) : (
              <>
                <h3 className="scs-docs-title">
                  Trail
                  {data.orders.length > 0 && <span className="faint"> · {data.orders.join(', ')}</span>}
                </h3>
                <TrailSteps steps={data.trail} />
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * The Fabric Issue Register, for this GRN's rolls only: one line per challan.
 * The dyer and cutting columns show only when some challan went there.
 */
function IssueRegister({ rows, onOpen }) {
  if (!rows.length) return <p className="hint">Nothing issued from this GRN yet.</p>;
  const dyer = rows.some((r) => r.receivedQty != null);
  const cutting = rows.some((r) => r.cutReceivedQty != null);
  const qty = (v, uom) => (v != null ? qtyText(v, uom) : <span className="faint">-</span>);
  const text = (v) => v || <span className="faint">-</span>;
  return (
    <TableWrap>
      <table className="data">
        <thead>
          <tr>
            <th>Date</th>
            <th>Challan No</th>
            <th>Issue to</th>
            <th>Party</th>
            <th>Style</th>
            <th>Order</th>
            <th className="num">Qty issued</th>
            {dyer && <th className="num">Dyer received</th>}
            {dyer && <th className="num">Balance at dyer</th>}
            {cutting && <th className="num">Cutting received</th>}
            {cutting && <th className="num">Returned to store</th>}
            {cutting && <th className="num">Pieces cut</th>}
            {cutting && <th className="num">Avg actual</th>}
            {cutting && <th className="num">Avg projected</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={`clickable${r.alert === 'warn' ? ' row-warn' : ''}`}
              title={r.alert === 'warn' ? 'Used more fabric per piece than the style master allows' : undefined}
              onClick={() => onOpen(r.route)}
            >
              <td className="nowrap">{fmtDate(r.issueDate)}</td>
              <td className="nowrap">{r.challanNo}</td>
              <td>{r.issueTo}</td>
              <td>{text(r.party)}</td>
              <td>{text(r.remark)}</td>
              <td>{text(r.orderNo)}</td>
              <td className="num nowrap">{qtyText(r.qty, r.uom)}</td>
              {dyer && <td className="num nowrap">{qty(r.receivedQty, r.uom)}</td>}
              {dyer && <td className="num nowrap">{qty(r.balanceQty, r.uom)}</td>}
              {cutting && <td className="num nowrap">{qty(r.cutReceivedQty, r.uom)}</td>}
              {cutting && <td className="num nowrap">{qty(r.returnedQty, r.uom)}</td>}
              {cutting && (
                <td className="num nowrap">{r.cuttingActual != null ? fmtNum(r.cuttingActual) : <span className="faint">-</span>}</td>
              )}
              {cutting && (
                <td className="num nowrap">
                  {r.avgActual != null ? (
                    <strong style={r.alert === 'warn' ? { color: 'var(--amber-ink)' } : undefined}>
                      {perPiece(r.avgActual, r.uom)}
                    </strong>
                  ) : (
                    <span className="faint">-</span>
                  )}
                </td>
              )}
              {cutting && (
                <td className="num nowrap">
                  {r.avgMaster != null ? perPiece(r.avgMaster, r.uom) : <span className="faint">-</span>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/** One step per stage, in pipeline order. */
function TrailSteps({ steps }) {
  return (
    <ol className="grt-trail">
      {steps.map((s) => (
        <li key={`${s.stage}|${s.uom}|${s.job ?? ''}`} className={`grt-step${s.to ? '' : ' is-open'}`}>
          <span className="label">
            {s.stage}
            {s.job && <> · {s.job}</>}
          </span>
          <span className="value">{qtyText(s.qty, s.uom)}</span>
          <span className="when">{when(s)}</span>
          {s.loss && <span className="loss">Loss {qtyText(s.loss, s.uom)}</span>}
        </li>
      ))}
    </ol>
  );
}

function Info({ label, children }) {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="detail-value">{children || <span className="faint">-</span>}</div>
    </div>
  );
}
