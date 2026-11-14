/**
 * Issue fabric against a dyeing or printing job, roll by roll, on the job itself.
 *
 * The job already says the order, the vendor, the process and which rolls may
 * go, so all that is left to say is how much off each and who is handing it
 * over. Same reasoning as IssueFabricModal on a cutting challan, and the same
 * rules: `/fabric-issues/preview` answers per roll as quantities are typed, and
 * the same create / batch endpoints post it - one roll as one issue, several as
 * one challan that posts together or not at all.
 */

import { useCallback, useEffect, useState } from 'react';
import { employees as employeesApi, fabricIssues as fiApi } from '../../services/erp.js';
import { Alert, CollapsibleField, Field, Modal, TextInput } from '../../components/ui.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import { fmtNum, todayInput } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';

export default function IssueJobWorkRollsModal({ job, onClose, onIssued }) {
  const rolls = (job.rolls ?? []).filter((r) => r.rollId && Number(r.toSendQty) > 0);

  const [employees, setEmployees] = useState([]);
  // rollId -> qty string; presence = picked. Starts with everything still to send.
  const [qtys, setQtys] = useState(() => Object.fromEntries(rolls.map((r) => [r.rollId, String(Number(r.toSendQty))])));
  const [previews, setPreviews] = useState({});
  const [employeeId, setEmployeeId] = useState('');
  const [issuedByName, setIssuedByName] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    employeesApi.options().then(setEmployees).catch(loadFailed(setEmployees, 'employees'));
  }, []);

  // In the job's own roll order, which is the order they post in.
  const picked = rolls.filter((r) => qtys[r.rollId] !== undefined);
  const pickedKey = picked.map((r) => `${r.rollId}:${qtys[r.rollId]}`).join(',');

  function toggle(r) {
    setQtys(({ [r.rollId]: current, ...rest }) =>
      current === undefined ? { ...rest, [r.rollId]: String(Number(r.toSendQty)) } : rest,
    );
  }

  /** "Can this much come off each roll?" - the posting's own checks, in advance. */
  const runPreview = useCallback(async () => {
    const lines = pickedKey ? pickedKey.split(',').map((l) => l.split(':')) : [];
    if (!lines.length) {
      setPreviews({});
      return;
    }
    try {
      const results = await Promise.all(
        lines.map(([rollId, qty], i) =>
          fiApi.preview({
            rollId,
            fabricQtyIssued: qty || undefined,
            purpose: job.process,
            batchRollIds: i > 0 ? lines.slice(0, i).map(([id]) => id) : undefined,
          }),
        ),
      );
      setPreviews(Object.fromEntries(lines.map(([rollId], i) => [rollId, results[i]])));
    } catch (e) {
      setPreviews({});
      setError(e.message);
    }
  }, [pickedKey, job.process]);

  useEffect(() => {
    const t = setTimeout(runPreview, 250);
    return () => clearTimeout(t);
  }, [runPreview]);

  /** Why this quantity cannot go: over the job's authority, or over the roll. */
  function limitOf(r) {
    const qty = Number(qtys[r.rollId]);
    if (qty > Number(r.toSendQty)) return Number(r.toSendQty);
    const availability = previews[r.rollId]?.availability;
    return availability && !availability.permitted ? availability.maxIssuable : null;
  }

  const total = picked.reduce((sum, r) => sum + Number(qtys[r.rollId] || 0), 0);
  const ready =
    picked.length > 0 &&
    picked.every(
      (r) => Number(qtys[r.rollId]) > 0 && previews[r.rollId]?.availability?.permitted && limitOf(r) === null,
    ) &&
    Boolean(employeeId || issuedByName.trim());

  async function post() {
    setBusy(true);
    setError('');
    const shared = {
      issueDate: todayInput(),
      purpose: job.process,
      orderId: job.orderId ?? job.order?.id,
      vendorId: job.vendorId ?? job.vendor?.id,
      issuedByEmployeeId: employeeId || null,
      issuedByName: issuedByName.trim() || null,
      remarks: remarks.trim() || null,
    };
    try {
      if (picked.length > 1) {
        await fiApi.createBatch({
          ...shared,
          rolls: picked.map((r) => ({ rollId: r.rollId, fabricQtyIssued: String(qtys[r.rollId]) })),
        });
      } else {
        await fiApi.create({
          ...shared,
          rollId: picked[0].rollId,
          fabricQtyIssued: String(qtys[picked[0].rollId]),
        });
      }
      onIssued(`${fmtNum(total)} ${job.uom} issued off ${picked.length} roll(s) to ${job.vendor?.vendorName ?? 'the vendor'}.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Issue fabric for ${job.dyeIssueNo}`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={post} disabled={!ready || busy}>
            {busy
              ? 'Posting…'
              : `Issue ${fmtNum(total)} ${job.uom ?? ''}${picked.length > 1 ? ` off ${picked.length} rolls` : ''}`}
          </button>
        </>
      }
    >
      {error && <Alert kind="error" onDismiss={() => setError('')}>{error}</Alert>}

      <TableWrap>
        <table className="data compact">
          <thead>
            <tr>
              <th />
              <th>Roll</th>
              <th className="num">Authorised</th>
              <th className="num">Sent out</th>
              <th className="num">Still to send</th>
              <th className="num">Issue</th>
            </tr>
          </thead>
          <tbody>
            {rolls.map((r) => {
              const isPicked = qtys[r.rollId] !== undefined;
              const limit = isPicked ? limitOf(r) : null;
              return (
                <tr key={r.id} className={isPicked ? 'is-selected' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      checked={isPicked}
                      onChange={() => toggle(r)}
                      aria-label={`Issue from roll ${r.rollNo}`}
                    />
                  </td>
                  <td className="code">{r.rollNo}</td>
                  <td className="num">{fmtNum(r.qty)}</td>
                  <td className="num">{fmtNum(r.issuedQty)}</td>
                  <td className="num">{fmtNum(r.toSendQty)} {job.uom}</td>
                  <td className="num" style={{ width: 130 }}>
                    {isPicked && (
                      <TextInput
                        inputMode="decimal"
                        value={qtys[r.rollId]}
                        error={limit !== null}
                        onChange={(e) => setQtys((q) => ({ ...q, [r.rollId]: e.target.value }))}
                        aria-label={`Quantity off roll ${r.rollNo}`}
                      />
                    )}
                    {limit !== null && (
                      <div className="err" style={{ fontSize: 11 }}>max {fmtNum(limit)}</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>

      <div className="form-grid two" style={{ marginTop: 14 }}>
        <Field label="Issued by" required>
          <select
            value={employeeId}
            onChange={(e) => {
              setEmployeeId(e.target.value);
              setIssuedByName('');
            }}
          >
            <option value="">Choose the person issuing…</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.empName} ({e.empId})
              </option>
            ))}
          </select>
        </Field>
        <Field label="…or type a name">
          <TextInput
            value={issuedByName}
            disabled={Boolean(employeeId)}
            onChange={(e) => setIssuedByName(e.target.value)}
          />
        </Field>
      </div>
      <CollapsibleField>
        <Field label="Remarks">
          <TextInput value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </CollapsibleField>
    </Modal>
  );
}
