/**
 * The Inventory reports - their rules, with no database.
 *
 * Every figure these reports show is worked out by a handful of pure
 * functions. A wrong one does not throw: it shows a transfer as stock bought,
 * a lot back from the dyer as still out, or an overdue shipment as in transit.
 * These cases pin each rule down.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';

import { _internal as ledger } from '../src/services/reports.stockLedger.js';
import { _internal as fulfilment } from '../src/services/reports.fulfilment.js';
import { _internal as trail } from '../src/services/reports.fabricTrail.js';
import { FABRIC_STAGES } from '../src/domain/fabricStage.js';

const D = (v) => new Prisma.Decimal(v);
const at = (iso) => new Date(`${iso}T00:00:00.000Z`);

describe('Stock in and out are netted document by document', () => {
  test('a transfer (store to cutting floor) is neither in nor out', () => {
    const m = ledger.netByDocument([
      { itemId: 'A', documentId: 'FI-1', direction: 'OUT', qtyIn: 0, qtyOut: 100, value: 1000 },
      { itemId: 'A', documentId: 'FI-1', direction: 'IN', qtyIn: 100, qtyOut: 0, value: 1000 },
    ]);
    assert.equal(m.get('A').inQty.toString(), '0');
    assert.equal(m.get('A').outQty.toString(), '0');
  });

  test('a dyeing return is out by its shrinkage', () => {
    const m = ledger.netByDocument([
      { itemId: 'A', documentId: 'DR-1', direction: 'OUT', qtyIn: 0, qtyOut: 300, value: 3000 },
      { itemId: 'A', documentId: 'DR-1', direction: 'IN', qtyIn: 293, qtyOut: 0, value: 3000 },
    ]);
    assert.equal(m.get('A').outQty.toString(), '7');
    assert.equal(m.get('A').inQty.toString(), '0');
  });

  test('a GRN is in, and opening + in - out = closing holds', () => {
    const rows = [
      { itemId: 'A', documentId: 'GRN-1', direction: 'IN', qtyIn: 500, qtyOut: 0, value: 5000 },
      { itemId: 'A', documentId: 'CPR-1', direction: 'OUT', qtyIn: 0, qtyOut: 120, value: 1200 },
      { itemId: 'A', documentId: 'CPR-1', direction: 'IN', qtyIn: 4, qtyOut: 0, value: 40 },
    ];
    const m = ledger.netByDocument(rows).get('A');
    const closing = rows.reduce((a, r) => a + r.qtyIn - r.qtyOut, 0);
    assert.equal(m.inQty.minus(m.outQty).toString(), String(closing));
    assert.equal(m.outQty.toString(), '116');
  });
});

describe('Committed stock', () => {
  test('is what each order still needs, never below zero for one order', () => {
    const required = new Map([
      ['O1|A', D(100)],
      ['O2|A', D(50)],
    ]);
    const issued = new Map([
      ['O1|A', D(130)], // over-issued: commits nothing, and covers nothing for O2
      ['O2|A', D(20)],
    ]);
    assert.equal(ledger.committedByItem(required, issued).get('A').toString(), '30');
  });

  test('an order with nothing left to take commits nothing', () => {
    const m = ledger.committedByItem(new Map([['O1|A', D(10)]]), new Map([['O1|A', D(10)]]));
    assert.equal(m.has('A'), false);
  });
});

describe('Stock movement - where it came from and went to', () => {
  test('a GRN comes from its supplier', () => {
    assert.equal(ledger.partyOf({ direction: 'IN', documentType: 'GRN' }, 'Bagru Prints'), 'Bagru Prints');
  });
  test('cutting consumption goes nowhere but into the cut', () => {
    assert.equal(ledger.partyOf({ direction: 'OUT', documentType: 'CUT_PIECES_RECEIPT' }, null), 'Consumed in cutting');
  });
  test('a document opens on its own screen', () => {
    assert.equal(ledger.documentRoute('FABRIC_ISSUE', 'x'), '/fabric-issues/x');
    assert.equal(ledger.documentRoute('DYEING_RECEIPT', 'x', 'r'), '/inventory/rolls/r');
  });
});

describe('Packing and shipments', () => {
  test('a packing line is Packed until a dispatch takes it', () => {
    assert.equal(fulfilment.packageStatus(null), 'PACKED');
    assert.equal(fulfilment.packageStatus({ status: 'PENDING' }), 'AWAITING_DISPATCH');
    assert.equal(fulfilment.packageStatus({ status: 'DISPATCHED' }), 'DISPATCHED');
    assert.equal(fulfilment.packageStatus({ status: 'DISPATCHED', deletedAt: new Date() }), 'PACKED');
  });

  test('a shipment past its ETA and not delivered is overdue', () => {
    const now = at('2026-11-20');
    assert.equal(fulfilment.shipmentStatus({ status: 'DISPATCHED', eta: at('2026-11-15') }, now), 'OVERDUE');
    assert.equal(fulfilment.shipmentStatus({ status: 'DISPATCHED', eta: at('2026-11-28') }, now), 'IN_TRANSIT');
    assert.equal(fulfilment.shipmentStatus({ status: 'DISPATCHED', eta: null }, now), 'IN_TRANSIT');
    assert.equal(fulfilment.shipmentStatus({ status: 'PENDING' }, now), 'AWAITING_DISPATCH');
  });

  test('delivered after the ETA is delivered late', () => {
    const s = (deliveredOn) => fulfilment.shipmentStatus({ status: 'DELIVERED', eta: at('2026-11-15'), deliveredOn }, at('2026-12-01'));
    assert.equal(s('2026-11-14'), 'DELIVERED');
    assert.equal(s('2026-11-18'), 'DELIVERED_LATE');
  });

  test('the delivered date is the first change into Delivered', () => {
    const m = fulfilment.deliveredDates([
      { recordId: 'D1', before: { status: 'PENDING' }, after: { status: 'DISPATCHED' }, createdAt: at('2026-11-01') },
      { recordId: 'D1', before: { status: 'DISPATCHED' }, after: { status: 'DELIVERED' }, createdAt: at('2026-11-09') },
      { recordId: 'D1', before: { status: 'DELIVERED' }, after: { status: 'DELIVERED', remarks: 'x' }, createdAt: at('2026-11-12') },
    ]);
    assert.equal(m.get('D1').toISOString().slice(0, 10), '2026-11-09');
  });

  test('box numbers are listed once, in order, and a long list is cut short', () => {
    assert.equal(fulfilment.boxList(['17', '1-16', '17']), '1-16, 17');
    assert.equal(fulfilment.boxList(['1', '2', '3', '4'], 2), '1, 2 +2 more');
  });
});

describe('Fabric stage-wise', () => {
  test('the stage follows the location first, the roll second', () => {
    assert.equal(trail.holdingStage('AT DYEING VENDOR', { stage: 'RAW' }), 'DYEING');
    assert.equal(trail.holdingStage('WITH JOB WORKER', { stage: 'ISSUED_FOR_PRINTING' }), 'PRINTING');
    assert.equal(trail.holdingStage('CUTTING FLOOR', { stage: 'ISSUED_TO_CUTTING' }), 'CUTTING');
    assert.equal(trail.holdingStage('MAIN STORE', { stage: 'DYED' }), 'PROCESSED');
    assert.equal(trail.holdingStage('MAIN STORE', { stage: 'SCRUTINY_HOLD' }), 'ON_HOLD');
    assert.equal(trail.holdingStage('MAIN STORE', { stage: 'RAW', isHeld: true }), 'ON_HOLD');
    assert.equal(trail.holdingStage('MAIN STORE', { stage: 'RAW' }), 'INWARD');
  });

  test('a lot past its stage limit is delayed; a hold is a hold', () => {
    const now = at('2026-11-16');
    const cutting = FABRIC_STAGES.find((s) => s.code === 'CUTTING').limit;
    assert.equal(trail.trackStatus('CUTTING', cutting, null, now), 'ON_TRACK');
    assert.equal(trail.trackStatus('CUTTING', cutting + 1, null, now), 'DELAYED');
    assert.equal(trail.trackStatus('ON_HOLD', 400, null, now), 'ON_HOLD');
    assert.equal(trail.trackStatus('DISPATCHED', 400, null, now), 'COMPLETED');
  });

  test('a job work lot is delayed once its due date passes, however recent', () => {
    assert.equal(trail.trackStatus('DYEING', 2, at('2026-11-10'), at('2026-11-16')), 'DELAYED');
    assert.equal(trail.trackStatus('DYEING', 2, at('2026-11-20'), at('2026-11-16')), 'ON_TRACK');
  });

  test('after cutting, a lot is where its order’s pieces have got furthest', () => {
    const p = {
      cut: { first: at('2026-11-01'), pcs: D(500) },
      stitched: { first: at('2026-11-03'), pcs: D(480) },
      packed: { first: at('2026-11-09'), pcs: D(300) },
    };
    const step = trail.furthestStep(p);
    assert.equal(step.stage, 'PACKING');
    assert.equal(step.since.toISOString().slice(0, 10), '2026-11-09');
    assert.equal(trail.furthestStep({}), null);
  });
});

describe('Dyeing ledger', () => {
  test('loss is only worked out once the lot is all back', () => {
    assert.equal(trail.lossRatio(D(300), D(150), false), null);
    assert.equal(trail.lossRatio(D(300), D(291), true).toFixed(1), '3.0');
  });

  test('a job of several rolls is one line per roll, each with its own returns', () => {
    const job = {
      status: 'IN_PROGRESS',
      workflowState: 'APPROVED',
      rollId: 'R1',
      qty: 560,
      issuedQty: 560,
      expectedReturnQty: 543,
      roll: null,
      rolls: [
        { rollId: 'R1', roll: null, qty: 300, issuedQty: 300, expectedReturnQty: 291 },
        { rollId: 'R2', roll: null, qty: 260, issuedQty: 260, expectedReturnQty: 252 },
      ],
      receipts: [
        { rollId: 'R1', qtyReceived: 293, receiptDate: at('2026-11-05'), receiptNo: 'DR-1', scrutiny: null },
        {
          rollId: 'R2',
          qtyReceived: 100,
          receiptDate: at('2026-11-06'),
          receiptNo: 'DR-2',
          scrutiny: { id: 'S1', decision: 'REJECT', qtyAffected: 12, deletedAt: null },
        },
      ],
    };
    const [r1, r2] = trail.jobLines(job);
    assert.equal(r1.received.toString(), '293');
    assert.equal(r1.done, true); // 293 back of 291 expected
    assert.equal(r2.done, false); // 100 back of 252 expected
    assert.equal(r2.rejected.toString(), '12');
  });

  test('GRN-wise: rolls of one GRN on a job are one line, summed; another GRN is its own', () => {
    const grn = (id, grnNo) => ({ id, grnNo, grnDate: at('2026-10-01'), headerId: null, header: null });
    const roll = (id, g) => ({ id, rollNo: id, dyeLot: null, grn: g, parentRoll: null });
    const g1 = grn('G1', 'GRN-001');
    const g2 = grn('G2', 'GRN-002');
    const job = {
      status: 'IN_PROGRESS',
      workflowState: 'APPROVED',
      roll: null,
      rolls: [
        { rollId: 'R1', roll: roll('R1', g1), qty: 300, issuedQty: 300, expectedReturnQty: 291 },
        { rollId: 'R2', roll: roll('R2', g1), qty: 260, issuedQty: 260, expectedReturnQty: 252 },
        { rollId: 'R3', roll: roll('R3', g2), qty: 100, issuedQty: 100, expectedReturnQty: 97 },
      ],
      receipts: [
        { rollId: 'R1', qtyReceived: 293, receiptDate: at('2026-11-05'), receiptNo: 'DR-1', scrutiny: null },
        { rollId: 'R2', qtyReceived: 254, receiptDate: at('2026-11-07'), receiptNo: 'DR-2', scrutiny: null },
      ],
    };
    const [a, b] = trail.jobGrnLines(job);
    assert.equal(a.grnNo, 'GRN-001');
    assert.equal(a.rolls.length, 2);
    assert.equal(a.sent.toString(), '560');
    assert.equal(a.received.toString(), '547');
    assert.equal(a.done, true);
    assert.equal(a.lastBack.toISOString().slice(0, 10), '2026-11-07');
    assert.equal(b.grnNo, 'GRN-002');
    assert.equal(b.received.toString(), '0');
    assert.equal(b.done, false);
  });
});

describe('GRN audit trail - the trail in short', () => {
  const e = (seq, stage, entryDate, exitDate, qty, loss, uom = 'Mtrs', doc = null) => ({
    seq, stage, entryDate: at(entryDate), exitDate: exitDate ? at(exitDate) : null,
    qty: D(qty), loss: loss == null ? null : D(loss), uom, doc,
  });

  test('one step per stage, in pipeline order, summing quantity and loss', () => {
    const steps = trail.shortTrail([
      e(4, 'Cutting', '2026-11-05', '2026-11-07', 100, 3, 'Mtrs', 'FI-2'),
      e(0, 'Received', '2026-11-01', '2026-11-04', 300, null, 'Mtrs', 'GRN-1'),
      e(4, 'Cutting', '2026-11-04', '2026-11-06', 150, 2, 'Mtrs', 'FI-1'),
      e(7, 'Stitching', '2026-11-08', null, 400, null, 'Pcs', 'Unit 1'),
    ]);
    assert.deepEqual(steps.map((s) => s.stage), ['Received', 'Cutting', 'Stitching']);
    const cut = steps[1];
    assert.equal(cut.qty, '250.0000');
    assert.equal(cut.loss, '5.0000');
    assert.equal(cut.from.toISOString().slice(0, 10), '2026-11-04');
    assert.equal(cut.to.toISOString().slice(0, 10), '2026-11-07');
    assert.equal(cut.documents, 2);
    assert.equal(steps[0].loss, null);
  });

  test('a step with any of it still there has no end date; pieces are whole numbers', () => {
    const [step] = trail.shortTrail([
      e(7, 'Stitching', '2026-11-08', '2026-11-09', 400, null, 'Pcs'),
      e(7, 'Stitching', '2026-11-10', null, 100.4, null, 'Pcs'),
    ]);
    assert.equal(step.to, null);
    assert.equal(step.qty, '500');
  });
});
