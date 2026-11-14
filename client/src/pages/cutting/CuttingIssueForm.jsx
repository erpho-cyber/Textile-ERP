/**
 * Cutting Issue — the last document in the application.
 *
 * ===========================================================================
 *  ELEVEN CHECKS, ALL VISIBLE, ALL THE TIME
 * ===========================================================================
 *
 * Cloth that has been cut cannot be un-cut, and there is no module downstream
 * of this one to correct it with. So the verification is not a gate at the end
 * of the form - it is the form's centrepiece, running against the server as the
 * supervisor fills it in, in a panel that stays in view beside the steps:
 *
 *      1 Order exists              7 Stock and availability
 *      2 Order is valid            8 Within permitted quantity
 *      3 Planning exists           9 Excess authorised
 *      4 Plan approval exists     10 Remainder reconciles
 *      5 Approval is approved     11 Cut pieces checked
 *      6 Fabric process complete
 *
 * Every check shows, passed as well as failed - a supervisor waiting on a plan
 * approval needs to see that the other ten are fine, not just that something
 * is wrong. The Post button is disabled until all of them pass, and the server
 * runs the whole set again inside the transaction regardless.
 *
 * ===========================================================================
 *  FOUR STEPS, EACH FOLDING AWAY WHEN IT IS ANSWERED
 * ===========================================================================
 *
 *  Order -> plan approval -> fabric issue -> pieces. A finished step folds to
 *  one line carrying its answer (tap it to change), so the page does not grow
 *  into three long lists above the one number that matters.
 *
 *  Where there is only one possible answer - one approved plan for the order,
 *  one cutting issue of fabric - it is picked and the step moves on by itself.
 *  The container comes from the plan approval; it is typed only when the
 *  approval carries none.
 *
 *  The pieces stepper is measured against the received pieces ready for
 *  stitching (Cut Pieces Receipt), which is the quantity check 11 holds it to,
 *  and its Max fills that in.
 *
 * A shop-floor screen: big pickers, minimal typing, a confirmation sheet, and
 * an explicit warning that posting cannot be undone.
 */

import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  cutPiecesReceipts as cprApi,
  cuttingIssues as ciApi,
  fabricIssues as fiApi,
  orders as ordersApi,
  planApprovals as paApi,
  styles as stylesApi,
} from '../../services/erp.js';
import {
  BigButton,
  CheckList,
  ConfirmSheet,
  FloorAlert,
  FloorStep,
  PickerCard,
  PickerList,
  QtyStepper,
} from '../../components/mobile.jsx';
import { ExcessPanel } from '../../components/workflow.jsx';
import { CollapsibleField, Field, MasterSelect, PageHeader, TextArea, TextInput } from '../../components/ui.jsx';
import { fmtNum, todayInput } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';

let unitKeySeq = 0;
const blankUnit = () => ({ key: ++unitKeySeq, firmName: '', pcs: '', handles: '' });

export default function CuttingIssueForm() {
  const navigate = useNavigate();

  const [orders, setOrders] = useState([]);
  const [approvals, setApprovals] = useState(null);
  const [issues, setIssues] = useState(null);
  /** Received cut pieces for the order - what check 11 lets go to stitching. */
  const [pieces, setPieces] = useState(null);

  const [orderId, setOrderId] = useState('');
  const [approvalId, setApprovalId] = useState('');
  /** The plan is optional: cutting may go ahead with none chosen. */
  const [noPlan, setNoPlan] = useState(false);
  const planDone = Boolean(approvalId) || noPlan;
  const [planningId, setPlanningId] = useState('');
  /** Every fabric issue the pieces were cut from, in the order they were picked. */
  const [fabricIssueIds, setFabricIssueIds] = useState([]);
  const [containerNo, setContainerNo] = useState('');
  const [remarks, setRemarks] = useState('');
  /*
   * The stitching units the pieces go to, and how many each. Required:
   * Stitching, Hourly Monitoring and Inline QC each list only the orders cut
   * FOR their unit (CuttingIssue.firmName), so a challan posted with no unit
   * sent its pieces nowhere any later screen could find them. Several units
   * post as one challan each, so every unit's screens still find their own.
   */
  const [units, setUnits] = useState(() => [blankUnit()]);
  const setUnit = (key, patch) => setUnits((us) => us.map((u) => (u.key === key ? { ...u, ...patch } : u)));
  const cuttingPcs = units.reduce((a, u) => a + (Number(u.pcs) || 0), 0);

  // No fabric quantities here: the cloth the pieces were cut from is accounted
  // for on the Cut Pieces Receipt, where they were counted in. This challan
  // sends received pieces to stitching and moves no fabric.

  /** The order's style panel list, when it has one: handles are then derived. */
  const [perBag, setPerBag] = useState(null);

  /*
   * Which step is open. Not derived: after an answer the flow moves on by
   * itself, but somebody reopening a step to change it must stay there.
   */
  const [step, setStep] = useState(1);

  const [preview, setPreview] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    ordersApi.options().then(setOrders).catch(loadFailed(setOrders, 'orders'));
  }, []);

  const order = orders.find((o) => o.id === orderId);
  const approval = (approvals ?? []).find((a) => a.id === approvalId);
  const chosenIssues = fabricIssueIds.map((id) => (issues ?? []).find((i) => i.id === id)).filter(Boolean);
  const toggleIssue = (id) =>
    setFabricIssueIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  function chooseApproval(a) {
    setNoPlan(false);
    setApprovalId(a.id);
    setContainerNo(a.containerNo ?? orderContainer());
    setPlanningId(a.planning?.id ?? '');
    setStep(3);
  }

  function skipPlan() {
    setApprovalId('');
    setPlanningId('');
    setContainerNo(orderContainer());
    setNoPlan(true);
    setStep(3);
  }

  /** The chosen order's container - its own, else its plan's (server-side). */
  function orderContainer(id = orderId) {
    return orders.find((o) => o.id === id)?.containerNo ?? '';
  }

  // Everything that hangs off the order. Only APPROVED plan approvals: check 5
  // would fail on anything else, so it is not offered rather than offered-and-
  // refused.
  useEffect(() => {
    setApprovals(null);
    setIssues(null);
    setPieces(null);
    if (!orderId) return undefined;
    let live = true;

    const styleId = orders.find((o) => o.id === orderId)?.style?.id;
    if (styleId) {
      stylesApi.get(styleId).then((st) => live && setPerBag(st?.panelsPerBag ?? null)).catch(() => setPerBag(null));
    } else {
      setPerBag(null);
    }
    paApi
      .options({ orderId, approvedOnly: 'true' })
      .then((rows) => {
        if (!live) return;
        setApprovals(rows);
        // One approved plan is the usual case - take it and move on. None at
        // all: the plan is optional, so the step answers itself.
        if (rows.length === 1) chooseApproval(rows[0]);
        else if (rows.length === 0) skipPlan();
      })
      .catch(loadFailed(setApprovals, 'approvals'));
    fiApi
      .list({ orderId, purpose: 'CUTTING', pageSize: 50 })
      .then((r) => {
        if (!live) return;
        const rows = r.rows ?? [];
        setIssues(rows);
        const posted = rows.filter((i) => i.posted);
        if (posted.length === 1) setFabricIssueIds([posted[0].id]);
      })
      .catch(loadFailed(setIssues, 'issues'));
    // Informational: a role without the receipt register simply gets no figure.
    cprApi.summary({ orderId }).then((s) => live && setPieces(s)).catch(() => setPieces(null));
    return () => {
      live = false;
    };
    // `orders` is only read for the style id; re-running on it would reset the
    // answers whenever the order list reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  // The fabric step answers itself when the approval step did and there was
  // only one issue to choose - move straight on to the pieces.
  useEffect(() => {
    if (step === 3 && planDone && fabricIssueIds.length && issues?.filter((i) => i.posted).length === 1) setStep(4);
  }, [step, planDone, fabricIssueIds, issues]);

  /** The eleven checks, run by the server as the form is filled in. */
  const runPreview = useCallback(async () => {
    if (!orderId) {
      setPreview(null);
      return;
    }
    try {
      setPreview(
        await ciApi.preview({
          orderId,
          planningId: planningId || null,
          planApprovalId: approvalId || null,
          fabricIssueIds,
          containerNo: containerNo || null,
          // The checks hold the whole lot, across every unit, to the plan and
          // to the received pieces - each unit's challan is a part of it.
          cuttingPcsIssued: cuttingPcs > 0 ? String(cuttingPcs) : undefined,
        }),
      );
      setError('');
    } catch (e) {
      setPreview(null);
      setError(e.message);
    }
  }, [orderId, planningId, approvalId, fabricIssueIds, containerNo, cuttingPcs]);

  useEffect(() => {
    const id = setTimeout(runPreview, 350);
    return () => clearTimeout(id);
  }, [runPreview]);

  /**
   * Drafting then posting, in two calls.
   *
   * A draft is not verified - it is a form somebody is filling in - and posting
   * runs the checks again inside the transaction. Doing it in two steps means a
   * challan that fails on the last check still exists as a draft to come back
   * to, rather than being lost.
   *
   * SEVERAL UNITS ARE SEVERAL CHALLANS - one each, since every unit's screens
   * list only the challans cut for it. All are drafted first, then posted in
   * turn; one refused part way leaves the rest as drafts, and the message says
   * which went through so nothing is posted twice.
   */
  async function post() {
    setBusy(true);
    setError('');
    const done = [];
    const drafts = [];
    try {
      for (const u of units) {
        drafts.push(
          await ciApi.create({
            issueDate: todayInput(),
            orderId,
            planningId: planningId || null,
            planApprovalId: approvalId || null,
            fabricIssueIds,
            containerNo: containerNo || null,
            firmName: u.firmName,
            plannedCutting: preview?.context.plannedCuttingPcs ?? undefined,
            cuttingPcsIssued: String(u.pcs),
            // Derived on the server from the style's panel list where it has one.
            handleIssued: perBag || u.handles === '' ? undefined : String(u.handles),
            remarks: remarks || null,
          }),
        );
      }
      for (const d of drafts) {
        done.push(await ciApi.post(d.id, { remarks: remarks || undefined }));
      }
      setConfirming(false);
      navigate(done.length === 1 ? `/cutting-issues/${done[0].id}` : '/cutting-issues');
    } catch (e) {
      const left = drafts.slice(done.length).map((d) => d.challanNo);
      setError(
        done.length
          ? `${done.map((d) => d.challanNo).join(', ')} posted. ` +
              `${left.join(', ')} could not be: ${e.message} It is saved as a draft - post it from All challans.`
          : e.message,
      );
      setBusy(false);
      setConfirming(false);
    }
  }

  const ctx = preview?.context;
  const readyPcs = pieces ? Math.max(0, Number(pieces.pcsReadyToIssue ?? 0)) : null;
  const handlesOf = (u) => (perBag ? (Number(u.pcs) || 0) * perBag.handlesPerBag : Number(u.handles) || 0);
  const handles = perBag || units.some((u) => u.handles !== '')
    ? fmtNum(units.reduce((a, u) => a + handlesOf(u), 0))
    : '-';
  const unitNames = units.map((u) => u.firmName).filter(Boolean);
  const repeatedUnit = unitNames.find((n, i) => unitNames.indexOf(n) !== i);
  const unitsReady = units.every((u) => u.firmName && Number(u.pcs) > 0) && !repeatedUnit;
  const ready = preview?.canPost && cuttingPcs > 0 && unitsReady;

  /** Why Post is still disabled, in one line under the button. */
  const blocker = !orderId
    ? 'Choose the order.'
    : !planDone
      ? 'Choose an approved plan, or continue without one.'
      : units.some((u) => !u.firmName)
        ? `Choose the stitching unit${units.length > 1 ? ' on every row' : ' the pieces go to'}.`
        : repeatedUnit
          ? `${repeatedUnit} is chosen twice - put its pieces on one row.`
          : units.some((u) => !(Number(u.pcs) > 0))
            ? `Enter the pieces going to ${units.length > 1 ? 'each unit' : 'stitching'}.`
            : preview && !preview.canPost
              ? `${preview.failures.length} check${preview.failures.length === 1 ? '' : 's'} not passed - see above.`
              : null;

  return (
    <div className="floor-page ci-page">
      <PageHeader
        title="Issue cutting to stitching"
        actions={
          <button type="button" className="btn" onClick={() => navigate('/cutting-issues')}>
            All challans
          </button>
        }
      />

      {error && (
        <FloorAlert kind="error" title="Could not issue cutting" onDismiss={() => setError('')}>
          {error}
        </FloorAlert>
      )}

      <div className="ci-layout">
        <div className="ci-steps">
          {/* --- 1. The order ------------------------------------------------ */}
          <FloorStep
            index={1}
            title="Which order"
            open={step === 1}
            done={Boolean(orderId)}
            onReopen={() => setStep(1)}
            summary={order ? `${order.orderNo}, ${order.buyer?.buyerName ?? ''}, ${order.style?.styleNo ?? ''}` : ''}
          >
            <PickerList
              items={orders}
              selectedId={orderId}
              onSelect={(id) => {
                setOrderId(id);
                setApprovalId('');
                setNoPlan(false);
                setPlanningId('');
                setFabricIssueIds([]);
                setContainerNo(orderContainer(id));
                setUnits([blankUnit()]);
                setStep(2);
              }}
              searchPlaceholder="Search or scan an order number…"
              searchKeys={['orderNo']}
              emptyMessage="No open orders."
              render={(o, { selected, select }) => (
                <PickerCard
                  selected={selected}
                  onSelect={select}
                  title={o.orderNo}
                  subtitle={`${o.buyer?.buyerName ?? ''}, ${o.style?.styleNo ?? ''}`}
                  meta={o.style?.styleDescription}
                  right={
                    <>
                      {fmtNum(o.orderQty)}
                      <div className="faint" style={{ fontSize: 11, fontWeight: 400 }}>pcs</div>
                    </>
                  }
                />
              )}
            />
          </FloorStep>

          {/* --- 2. The approved plan ---------------------------------------- */}
          <FloorStep
            index={2}
            title="Approved plan (optional)"
            open={step === 2 && Boolean(orderId)}
            done={planDone}
            onReopen={() => setStep(2)}
            summary={
              approval
                ? `${approval.approvalNo} v${approval.version}` +
                  `${approval.containerNo ? `, container ${approval.containerNo}` : ''}` +
                  `${approval.plannedCuttingPcs ? `, ${fmtNum(approval.plannedCuttingPcs)} pcs planned` : ''}`
                : noPlan
                  ? 'No plan'
                  : ''
            }
          >
            {approvals === null ? (
              <p className="hint">Looking for approved plans…</p>
            ) : approvals.length === 0 ? (
              <p className="hint">No approved plan for this order.</p>
            ) : (
              <PickerList
                items={approvals}
                selectedId={approvalId}
                onSelect={(id, a) => chooseApproval(a)}
                searchPlaceholder="Search an approval number…"
                searchKeys={['approvalNo', 'containerNo']}
                render={(a, { selected, select }) => (
                  <PickerCard
                    selected={selected}
                    onSelect={select}
                    title={a.approvalNo}
                    badge={`v${a.version}`}
                    subtitle={a.containerNo ? `container ${a.containerNo}` : 'no container'}
                    meta={a.planning ? `plan ${a.planning.planNo}` : 'no plan linked'}
                    right={
                      <>
                        {a.plannedCuttingPcs ? fmtNum(a.plannedCuttingPcs) : '-'}
                        <div className="faint" style={{ fontSize: 11, fontWeight: 400 }}>planned</div>
                      </>
                    }
                  />
                )}
              />
            )}
            {approvals !== null && (
              <div className="floor-actions">
                <BigButton kind="ghost" onClick={skipPlan}>
                  Continue without a plan
                </BigButton>
              </div>
            )}
          </FloorStep>

          {/* --- 3. The fabric issue ----------------------------------------- */}
          <FloorStep
            index={3}
            title="Which fabric it was cut from"
            open={step === 3 && planDone}
            done={Boolean(planDone && fabricIssueIds.length)}
            onReopen={() => setStep(3)}
            summary={
              chosenIssues.length === 1
                ? `${chosenIssues[0].issueNo}, roll ${chosenIssues[0].roll?.rollNo ?? '-'}, ` +
                  `${fmtNum(chosenIssues[0].fabricQtyIssued)} ${chosenIssues[0].uom}`
                : chosenIssues.length > 1
                  ? `${chosenIssues.length} issues, ${chosenIssues.map((i) => i.issueNo).join(', ')}`
                  : ''
            }
          >
            {issues === null ? (
              <p className="hint">Looking for fabric issued to cutting…</p>
            ) : issues.length === 0 ? (
              <FloorAlert kind="warning" title="No fabric issued for cutting on this order">
                Issue the fabric to cutting on a <Link to="/fabric-issues/new">Fabric Issue</Link> first.
              </FloorAlert>
            ) : (
              <>
                {/* Tapping toggles: the pieces are often cut from several
                    rolls, so the supervisor says when the list is complete. */}
                <PickerList
                  items={issues}
                  selectedIds={fabricIssueIds}
                  onSelect={toggleIssue}
                  searchPlaceholder="Search an issue or roll number…"
                  searchKeys={['issueNo']}
                  render={(i, { selected, select }) => (
                    <PickerCard
                      selected={selected}
                      onSelect={select}
                      disabled={!i.posted}
                      title={i.issueNo}
                      subtitle={`roll ${i.roll?.rollNo ?? '-'}, ${i.fabricName ?? ''}`}
                      meta={i.posted ? 'posted to the ledger' : 'not posted - cannot be cut from yet'}
                      right={
                        <>
                          {fmtNum(i.fabricQtyIssued)}
                          <div className="faint" style={{ fontSize: 11, fontWeight: 400 }}>{i.uom}</div>
                        </>
                      }
                    />
                  )}
                />
                {fabricIssueIds.length > 0 && (
                  <div className="floor-actions">
                    <BigButton onClick={() => setStep(4)}>
                      Continue with {fabricIssueIds.length} fabric issue{fabricIssueIds.length === 1 ? '' : 's'}
                    </BigButton>
                  </div>
                )}
              </>
            )}
          </FloorStep>

          {/* --- 4. The pieces ----------------------------------------------- */}
          <FloorStep
            index={4}
            title="How many pieces"
            open={step === 4 && planDone}
            done={cuttingPcs > 0}
            onReopen={() => setStep(4)}
            summary={`${fmtNum(cuttingPcs)} pcs to ${unitNames.join(', ') || 'stitching'}`}
          >
            {/* Typed only when the approval does not carry one. Otherwise it is
                the approval's and is shown, not edited. */}
            {!approval?.containerNo && (
              <Field label="Container No">
                <TextInput value={containerNo} onChange={(e) => setContainerNo(e.target.value)} />
              </Field>
            )}

            {/* One block per unit. Each becomes its own challan, because each
                unit's Stitching screen lists only what was cut for it. */}
            {units.map((u, i) => {
              // What is left for this unit once the other rows have theirs.
              const others = units.reduce((a, o) => (o.key === u.key ? a : a + (Number(o.pcs) || 0)), 0);
              const pool = readyPcs ?? (ctx?.plannedCuttingPcs != null ? Number(ctx.plannedCuttingPcs) : null);
              const left = pool == null ? null : Math.max(0, pool - others);
              const multi = units.length > 1;
              const firstWith = units.findIndex((o) => o.firmName && o.firmName === u.firmName);
              const repeated = u.firmName && firstWith !== i;
              return (
                <div key={u.key} className={multi ? 'ci-unit ci-unit-card' : 'ci-unit'}>
                  {multi && (
                    <div className="ci-unit-head">
                      <span>Unit {i + 1}</span>
                      <button type="button" className="btn btn-sm" aria-label={`Remove unit ${i + 1}`}
                        onClick={() => setUnits((us) => us.filter((x) => x.key !== u.key))}>
                        Remove
                      </button>
                    </div>
                  )}

                  <div className={multi ? 'ci-unit-row' : undefined}>
                    <Field
                      label="Stitching unit"
                      required
                      error={repeated ? `Already chosen for unit ${firstWith + 1}` : undefined}
                    >
                      <MasterSelect
                        listCode="StitchingUnit"
                        value={u.firmName}
                        currentValue={u.firmName}
                        onChange={(e) => setUnit(u.key, { firmName: e.target.value })}
                        placeholder="Choose the receiving unit…"
                      />
                    </Field>

                    <QtyStepper
                      id={`ci-pcs-${u.key}`}
                      value={u.pcs}
                      onChange={(v) => setUnit(u.key, { pcs: v })}
                      uom="Pcs"
                      label={multi ? 'Good pieces' : 'Good pieces going to stitching'}
                      available={readyPcs === null ? null : left}
                      max={left ?? undefined}
                      compact={multi}
                      hint={
                        readyPcs === null && i === 0
                          ? 'Only pieces received on a Cut Pieces Receipt can be issued.'
                          : undefined
                      }
                    />
                  </div>

                  {!perBag && (
                    <QtyStepper
                      id={`ci-handles-${u.key}`}
                      value={u.handles}
                      onChange={(v) => setUnit(u.key, { handles: v })}
                      uom="Pcs"
                      label="Handles issued"
                      compact
                    />
                  )}
                </div>
              );
            })}

            <div className="ci-units-foot">
              <button type="button" className="btn" onClick={() => setUnits((us) => [...us, blankUnit()])}>
                + Add another unit
              </button>
            </div>

            {readyPcs === 0 && (
              <FloorAlert kind="warning" title="No cut pieces ready">
                Count the cut pieces in on a <Link to="/cut-pieces-receipts">Cut Pieces Receipt</Link> first.
              </FloorAlert>
            )}

            {(cuttingPcs > 0 || perBag) && (
              <div className="ci-totals">
                <div>
                  <div className="ci-totals-label">To stitching</div>
                  <div className="ci-totals-value">{fmtNum(cuttingPcs)} <span>pcs</span></div>
                  {units.length > 1 && <div className="ci-totals-sub">{units.length} units</div>}
                </div>
                <div>
                  <div className="ci-totals-label">Handles</div>
                  <div className="ci-totals-value">{handles}</div>
                  {perBag && <div className="ci-totals-sub">{perBag.handlesPerBag} per bag</div>}
                </div>
                {perBag && (
                  <div>
                    <div className="ci-totals-label">Panels</div>
                    <div className="ci-totals-value">{fmtNum(cuttingPcs * perBag.panelsPerBag)}</div>
                    <div className="ci-totals-sub">{perBag.panelsPerBag} per bag</div>
                  </div>
                )}
              </div>
            )}

            <CollapsibleField>
              <Field label="Remarks">
                <TextArea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </Field>
            </CollapsibleField>
          </FloorStep>
        </div>

        {/* --- The checks and the decision, kept in view -------------------- */}
        <aside className="ci-side">
          {!orderId ? (
            <div className="ci-side-empty">
              Pick an order and the eleven checks run here as you fill the form in. Post stays off
              until every one of them passes.
            </div>
          ) : (
            <>
              {preview ? (
                <CheckList checks={preview.verification} title="Checks" />
              ) : (
                <p className="hint">Running the checks…</p>
              )}

              {preview?.excess && !preview.excess.within && (
                <ExcessPanel excess={preview.excess} title="Excess over the approved plan" />
              )}

              {ctx && (
                <dl className="ci-summary">
                  <dt>Order</dt><dd>{ctx.orderNo}</dd>
                  <dt>Style</dt><dd>{ctx.styleNo}</dd>
                  <dt>Plan</dt>
                  <dd>
                    {ctx.planNo ?? '-'}
                    {ctx.plannedCuttingPcs ? `, ${fmtNum(ctx.plannedCuttingPcs)} pcs` : ''}
                  </dd>
                  <dt>Container</dt><dd>{containerNo || ctx.containerNo || '-'}</dd>
                  <dt>Fabric</dt><dd>{ctx.fabricIssueNo ?? '-'}{ctx.rollNo ? `, roll ${ctx.rollNo}` : ''}</dd>
                  <dt>To stitching</dt><dd><strong>{cuttingPcs ? `${fmtNum(cuttingPcs)} pcs` : '-'}</strong></dd>
                  {units.length > 1 && units.map((u, i) => (
                    <Fragment key={u.key}>
                      <dt>{u.firmName || `Unit ${i + 1}`}</dt><dd>{u.pcs ? `${fmtNum(u.pcs)} pcs` : '-'}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}
            </>
          )}

          <div className="ci-post">
            <BigButton onClick={() => setConfirming(true)} disabled={!ready}>
              {units.length > 1 ? `Post ${units.length} challans` : 'Post the challan'}
            </BigButton>
            {blocker && <div className="hint ci-blocker">{blocker}</div>}
          </div>
        </aside>
      </div>

      {/* --- Confirm. Cloth gets cut. ---------------------------------------- */}
      <ConfirmSheet
        open={confirming}
        title="Issue these pieces to stitching?"
        summary={
          `${fmtNum(cuttingPcs)} pieces to stitching, against ${ctx?.orderNo ?? ''}` +
          `${containerNo ? ` / ${containerNo}` : ''}.`
        }
        lines={[
          { label: 'Order', value: ctx?.orderNo },
          { label: 'Style', value: ctx?.styleNo },
          ...(units.length === 1
            ? [{ label: 'Stitching unit', value: units[0].firmName }]
            : units.map((u) => ({ label: u.firmName, value: `${fmtNum(u.pcs)} pcs` }))),
          { label: 'Pieces', value: fmtNum(cuttingPcs) },
          { label: 'Handles', value: handles },
          { label: 'Plan approval', value: ctx?.approvalNo ? `${ctx.approvalNo} (v${ctx.approvalVersion})` : 'None' },
          { label: chosenIssues.length > 1 ? 'Fabric issues' : 'Fabric issue', value: ctx?.fabricIssueNo ?? '-' },
        ]}
        warning={
          'This is the last document in the pipeline. Once posted it is permanent. There is nothing ' +
          'downstream of it that could correct it, and cloth that has been cut cannot be un-cut.'
        }
        confirmLabel={units.length > 1 ? `Post ${units.length} challans` : 'Post the challan'}
        onConfirm={post}
        onCancel={() => setConfirming(false)}
        busy={busy}
      />
    </div>
  );
}
