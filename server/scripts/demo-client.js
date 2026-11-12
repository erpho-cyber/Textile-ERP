/**
 * CLIENT DEMO - everything around the cutting plan, so the plan is the only
 * thing typed in front of the client.
 *
 * ===========================================================================
 *  TWO STEPS
 * ===========================================================================
 *
 *  npm run demo:prepare      BEFORE the demo
 *      Buyer order (Demo Retail, TB-DEMO-001, Night Black)
 *      -> fabric PO, approved by Dinesh Sir
 *      -> inward gate pass -> GRN with three rolls in the Main Store
 *      The Planning form then shows the fabric on hand covering the order.
 *
 *  ---- LIVE: Planning -> New -> the demo order, Department "Cutting",
 *             one line (date, unit, pieces) -> Save -> Submit;
 *             log in as dinesh -> Approve. ----
 *
 *  npm run demo:after-plan   AFTER the plan is approved
 *      Reads the approved cutting plan and carries it through:
 *      fabric to the cutting floor (whole rolls, as many as the plan needs)
 *      -> Cut Pieces Receipt with each roll balanced, sample-checked
 *      -> Cutting Issue to the plan's unit, all eleven gates, posted.
 *      Optional: `-- SO-00003` names the order; otherwise the latest demo order.
 *
 * Everything goes through the running API (http://localhost:4000/api), so each
 * document is numbered, checked and approved by the application's own rules,
 * and nothing already in the database is touched. Maker-checker holds: the
 * desk that raises a document is never the one that approves it.
 *
 *  Logins (override with DEMO_PASSWORD / DEMO_ADMIN_PASSWORD):
 *    merch   - the order          ravi    - PO, gate pass, GRN, fabric issue
 *    dinesh  - every approval      maharaj - cut pieces receipt, cutting issue
 *    admin   - posts the cutting issue (only ADMIN holds CUTTING_ISSUE.APPROVE)
 */

import prisma from '../src/config/prisma.js';

const API = process.env.DEMO_API ?? 'http://localhost:4000/api';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Shekhawati@123';
const ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD ?? 'Admin@123';

/** Every demo order carries this in its remarks; after-plan finds it by it. */
const TAG = 'Client demo';

const DEMO = {
  buyerName: 'Demo Retail',
  styleNo: 'TB-DEMO-001',
  color: 'Night Black',
  orderQty: 500,
  unitPrice: '8.50',
  fabricVendor: 'Rajasthan Fabrics',
  fabricRate: '185',
};

/** Short and unique per run, for the identifiers the API does not number itself. */
const RUN = Date.now().toString(36).toUpperCase().slice(-4);

// ---------------------------------------------------------------------------
//  HTTP
// ---------------------------------------------------------------------------

class DemoError extends Error {}

async function login(username, password = PASSWORD) {
  let res;
  try {
    res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new DemoError(`The API is not answering at ${API}. Start it first: npm run dev`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new DemoError(`Login as ${username} failed: ${body.error?.message ?? res.status}`);
  return { name: username, token: body.data.accessToken };
}

async function call(who, method, path, payload) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const e = body.error ?? {};
    const details = e.details ? `\n      ${JSON.stringify(e.details)}` : '';
    throw new DemoError(`${method} ${path} as ${who.name} -> ${res.status} ${e.code ?? ''}: ${e.message ?? ''}${details}`);
  }
  return body.data;
}

const step = (label, value) => process.stdout.write(`    ${label.padEnd(18)} ${value}\n`);

/** A date `days` from today (IST calendar day), as YYYY-MM-DD. */
function day(days = 0) {
  const now = new Date(Date.now() + 5.5 * 3600_000);
  now.setUTCDate(now.getUTCDate() + days);
  return now.toISOString().slice(0, 10);
}

const round2 = (n) => Math.round(n * 100) / 100;
const fixed = (n) => round2(n).toFixed(2);

// ---------------------------------------------------------------------------
//  STEP 1 - PREPARE
// ---------------------------------------------------------------------------

async function prepare() {
  const [merch, ravi, dinesh] = await Promise.all([login('merch'), login('ravi'), login('dinesh')]);

  const buyer = await prisma.buyer.findFirst({ where: { buyerName: DEMO.buyerName, deletedAt: null } });
  const style = await prisma.style.findFirst({
    where: { styleNo: DEMO.styleNo, deletedAt: null },
    include: { bomLines: { where: { itemCategory: 'Fabric', deletedAt: null }, orderBy: { lineNo: 'asc' } } },
  });
  const vendor = await prisma.vendor.findFirst({ where: { vendorName: DEMO.fabricVendor, deletedAt: null } });
  if (!buyer || !style || !vendor) {
    throw new DemoError(
      `Needs buyer "${DEMO.buyerName}", style ${DEMO.styleNo} and vendor "${DEMO.fabricVendor}" - run npm run db:fresh first.`,
    );
  }
  const fabric = style.bomLines[0];
  const uom = fabric.uom ?? 'Mtrs';

  // The body fabric the whole order needs, wastage included, rounded up to a
  // whole 10 m - inside the style requirement plus the 2% PO buffer.
  const perPiece = Number(fabric.avgUtilisationPerPiece) * (1 + Number(fabric.wastagePct ?? 0));
  const fabricQty = Math.ceil((DEMO.orderQty * perPiece) / 10) * 10;

  // 1. Buyer order. A demo order left behind by a run that stopped before its
  //    PO is picked up again rather than raising a second one.
  const leftOver = await prisma.buyerOrder.findFirst({
    where: { remarks: { startsWith: TAG }, deletedAt: null, purchaseOrders: { none: { deletedAt: null } } },
    orderBy: { createdAt: 'desc' },
  });
  const order = leftOver
    ? await call(merch, 'GET', `/orders/${leftOver.id}`)
    : await call(merch, 'POST', '/orders', {
      orderDate: day(-7),
      buyerId: buyer.id,
      buyerDeliveryDate: day(60),
      currency: 'USD',
      lines: [{ styleId: style.id, orderQty: String(DEMO.orderQty), colorCode: DEMO.color }],
      remarks: `${TAG} - ${DEMO.styleNo} canvas tote`,
    });
  step('buyer order', `${order.orderNo} - ${DEMO.orderQty} pcs ${DEMO.styleNo} ${DEMO.color}${leftOver ? ' (already there)' : ''}`);
  if (order.lines.some((l) => l.unitPrice == null)) {
    await call(merch, 'PATCH', `/orders/${order.id}/pricing`, {
      currency: 'USD',
      lines: order.lines.map((l) => ({ id: l.id, unitPrice: DEMO.unitPrice })),
    });
  }
  step('', `priced at USD ${DEMO.unitPrice} a piece`);

  // 2. Fabric PO, approved
  const po = await call(ravi, 'POST', '/purchase-orders', {
    poDate: day(-6),
    item: 'Fabric',
    subCategory: fabric.subCategory ?? undefined,
    uom,
    orderQty: String(fabricQty),
    rate: DEMO.fabricRate,
    vendorId: vendor.id,
    orderId: order.id,
    styleId: style.id,
    orderMode: 'AS_PER_STYLE',
    excessAllowed: '0.02',
    hsnCode: fabric.hsnCode ?? undefined,
    gsm: fabric.gsm ?? undefined,
    content: fabric.content ?? undefined,
    colorCode: fabric.colorCode ?? DEMO.color,
    count: fabric.count ?? undefined,
    remarks: TAG,
  });
  await call(dinesh, 'POST', `/purchase-orders/${po.id}/approve`, { remarks: 'Approved' });
  step('purchase order', `${po.poId} - ${fabricQty} ${uom} @ ${DEMO.fabricRate}, approved by dinesh`);

  // 3. Lorry at the gate, then the GRN - three rolls into the Main Store
  const gp = await call(ravi, 'POST', '/gate-passes', {
    gatePassDate: day(-2),
    movementTime: `${day(-2)}T05:30:00.000Z`,
    type: 'INWARD',
    linkedDocNo: po.poId,
    item: 'Fabric',
    vendorId: vendor.id,
    partyName: vendor.vendorName,
    qty: String(fabricQty),
    uom,
    vehicleNo: 'RJ 14 GA 4521',
    driverName: 'Mohan Lal',
  });
  step('gate pass', gp.gatePassNo);

  const first = Math.round(fabricQty / 3);
  const sizes = [first, first, fabricQty - 2 * first];
  const rolls = sizes.map((qty, i) => ({ rollNo: `NB-${RUN}-${i + 1}`, qty: String(qty) }));
  const grn = await call(ravi, 'POST', '/grns', {
    billNo: `RF/${RUN}/26`,
    grnDate: day(-2),
    purchaseOrderId: po.id,
    gatePassId: gp.id,
    purpose: 'RAW_MATERIAL',
    receivingQty: String(fabricQty),
    rolls,
  });
  step('goods received', `${grn.grnNo} - rolls ${rolls.map((r) => `${r.rollNo} (${r.qty})`).join(', ')}`);

  const line = order.lines[0];
  process.stdout.write(`
  Ready. In front of the client:

    1. Log in as planner (or admin). Orders & Planning > Planning > New.
    2. Order ${order.orderNo}, line ${DEMO.styleNo} / ${DEMO.color}, Department: Cutting.
       The fabric panel shows ${fabricQty} ${uom} on hand - enough for all ${Number(line?.orderQty ?? DEMO.orderQty)} pieces.
    3. One line: a date, Unit 1 - Anil Kumar, ${DEMO.orderQty} pieces. Save, then Submit to Dinesh Sir.
    4. Log in as dinesh. Approve the plan (Dashboard > Approvals, or the plan itself).

  Then, to carry it through cutting:   npm run demo:after-plan
`);
}

// ---------------------------------------------------------------------------
//  STEP 2 - AFTER THE PLAN
// ---------------------------------------------------------------------------

async function afterPlan(orderNo) {
  // Named, or else the newest demo order with an approved cutting plan and
  // nothing cut yet - falling back to the newest demo order, for its message.
  const demoOrder = { remarks: { startsWith: TAG }, deletedAt: null };
  const readyToCut = {
    ...demoOrder,
    plannings: { some: { planDepartment: 'CUTTING', approvalStatus: 'APPROVED', deletedAt: null } },
    cuttingIssues: { none: { deletedAt: null } },
  };
  const where = orderNo
    ? { orderNo, deletedAt: null }
    : (await prisma.buyerOrder.count({ where: readyToCut })) ? readyToCut : demoOrder;
  const order = await prisma.buyerOrder.findFirst({
    where,
    orderBy: { createdAt: 'desc' },
    include: { lines: { where: { deletedAt: null }, orderBy: { lineNo: 'asc' } } },
  });
  if (!order) {
    throw new DemoError(orderNo ? `No order ${orderNo}.` : 'No demo order yet - run npm run demo:prepare first.');
  }

  const plan = await prisma.planning.findFirst({
    where: { orderId: order.id, planDepartment: 'CUTTING', deletedAt: null },
    orderBy: { createdAt: 'desc' },
    include: { lines: { where: { deletedAt: null }, orderBy: [{ lineDate: 'asc' }, { lineNo: 'asc' }] } },
  });
  if (!plan) throw new DemoError(`${order.orderNo} has no cutting plan yet. Make it on the Planning screen first.`);
  if (plan.approvalStatus !== 'APPROVED') {
    throw new DemoError(`${plan.planNo} is ${plan.approvalStatus.toLowerCase()} - approve it as dinesh first.`);
  }
  const pa = await prisma.planApproval.findFirst({
    where: { orderId: order.id, planningId: plan.id, approvalStatus: 'APPROVED', deletedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!pa) throw new DemoError(`${plan.planNo} is approved but has no approved Plan Approval - approve it on Dashboard > Approvals.`);

  const already = await prisma.cuttingIssue.findFirst({ where: { orderId: order.id, deletedAt: null } });
  if (already) throw new DemoError(`${order.orderNo} already has a cutting issue (${already.challanNo}). Nothing to do.`);

  const pieces = Number(plan.plannedQty);
  const unit = plan.lines.find((l) => l.unit)?.unit ?? 'Unit 1 - Anil Kumar';
  const style = await prisma.style.findUnique({
    where: { id: plan.styleId },
    include: { bomLines: { where: { itemCategory: 'Fabric', deletedAt: null }, orderBy: { lineNo: 'asc' } } },
  });
  const fabric = style.bomLines[0];
  const uom = fabric.uom ?? 'Mtrs';
  step('order / plan', `${order.orderNo} / ${plan.planNo} - ${pieces} pcs to cut, ${unit}`);

  const [ravi, maharaj, admin] = await Promise.all([
    login('ravi'),
    login('maharaj'),
    login('admin', ADMIN_PASSWORD),
  ]);

  // What the pieces will take: the BOM consumption plus a little cutting waste.
  const consumedTotal = round2(pieces * Number(fabric.avgUtilisationPerPiece));
  const wasteTotal = round2(consumedTotal * 0.015);
  const need = consumedTotal + wasteTotal;

  // 1. Whole rolls to the cutting floor, as many as the plan needs.
  const rolls = await prisma.fabricRoll.findMany({
    where: {
      deletedAt: null,
      writtenOffAt: null,
      balanceQty: { gt: 0 },
      OR: [{ location: 'MAIN STORE' }, { location: null }],
      isHeld: false,
      grn: { purchaseOrder: { orderId: order.id } },
    },
    orderBy: { rollNo: 'asc' },
  });
  const picked = [];
  let covered = 0;
  for (const r of rolls) {
    if (covered >= need) break;
    picked.push(r);
    covered += Number(r.balanceQty);
  }
  if (covered < need) {
    throw new DemoError(`The order's rolls hold ${fixed(covered)} ${uom}; ${pieces} pieces need ${fixed(need)}.`);
  }

  const issues = [];
  for (const r of picked) {
    const fi = await call(ravi, 'POST', '/fabric-issues', {
      issueDate: day(0),
      rollId: r.id,
      purpose: 'CUTTING',
      orderId: order.id,
      styleId: style.id,
      issuedByName: 'Ravi Prajapat',
      issuedToName: 'Maharaj Singh',
      fabricQtyIssued: String(r.balanceQty),
    });
    issues.push({ fi, issued: Number(r.balanceQty), rollNo: r.rollNo });
    step('fabric issue', `${fi.issueNo} - roll ${r.rollNo}, ${r.balanceQty} ${uom} to the cutting floor`);
  }

  // 2. Cut pieces counted in. Each roll balances:
  //    issued = consumed + remainder + wastage, filling the rolls in order.
  let toConsume = consumedTotal;
  let toWaste = wasteTotal;
  const cprRolls = issues.map(({ fi, issued }) => {
    const consumed = round2(Math.min(issued, toConsume));
    const wastage = round2(Math.min(issued - consumed, toWaste));
    toConsume = round2(toConsume - consumed);
    toWaste = round2(toWaste - wastage);
    return {
      fabricIssueId: fi.id,
      fabricUom: uom,
      issuedQty: fixed(issued),
      consumedQty: fixed(consumed),
      remainderQty: fixed(issued - consumed - wastage),
      wastageQty: fixed(wastage),
    };
  });

  const cpr = await call(maharaj, 'POST', '/cut-pieces-receipts', {
    receiptDate: day(0),
    orderId: order.id,
    styleId: style.id,
    cuttingMasterName: 'Bhagwan Sahay',
    colorCode: order.lines[0]?.colorCode ?? undefined,
    lotNo: `LOT-${RUN}`,
    pcsReceived: String(pieces),
    pcsRejected: '0',
    rolls: cprRolls,
    remarks: TAG,
  });
  step('cut pieces', `${cpr.receiptNo ?? cpr.id} - ${pieces} pcs, ${fixed(consumedTotal)} ${uom} consumed`);
  try {
    await call(maharaj, 'POST', `/cut-pieces-receipts/${cpr.id}/check`, { sampleQty: '20', defects: [] });
    step('', 'sample of 20 checked, no defects');
  } catch (e) {
    step('', `(sample check skipped: ${e.message.split(':').pop().trim()})`);
  }

  // 3. Cutting issue to the unit - all eleven gates, then posted.
  const ci = await call(maharaj, 'POST', '/cutting-issues', {
    issueDate: day(0),
    orderId: order.id,
    styleId: style.id,
    firmName: unit,
    plannedCutting: String(pieces),
    unitWiseCuttingPcsToBeIssued: String(pieces),
    cuttingPcsIssued: String(pieces),
    planningId: plan.id,
    planApprovalId: pa.id,
    fabricIssueIds: issues.map((i) => i.fi.id),
    containerNo: plan.containerNo ?? undefined,
    remarks: TAG,
  });
  await call(admin, 'POST', `/cutting-issues/${ci.id}/post`, {});
  step('cutting issue', `${ci.challanNo} - ${pieces} pcs to ${unit}, posted`);

  process.stdout.write(`
  Done. ${unit} can now record stitching against ${order.orderNo}
  (Stitching > Stitching Record / Hourly Monitoring).
`);
}

// ---------------------------------------------------------------------------

const [mode = 'prepare', arg] = process.argv.slice(2);
process.stdout.write(`\nClient demo - ${mode}\n\n`);
(mode === 'after-plan' ? afterPlan(arg) : prepare())
  .catch((e) => {
    process.stdout.write(`\n  STOPPED: ${e instanceof DemoError ? e.message : e.stack}\n\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
