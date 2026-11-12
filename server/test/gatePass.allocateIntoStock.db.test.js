/**
 * ALLOCATING A GATE PASS AGAINST A PO PUTS THE GOODS INTO STOCK.
 * REQUIRES A DATABASE.
 *
 *     node --test test/gatePass.allocateIntoStock.db.test.js
 *
 * The store allocates an inward pass to its PO lines and expects the stock to
 * move there and then, with no separate receipt to key. Under the hood the
 * allocation posts the receipt through the same path a hand-keyed GRN takes,
 * so these tests assert the effect on stock, on the PO and on the pass - and
 * that a refused receipt leaves the pass unallocated rather than matched to an
 * order with its goods nowhere in stock.
 */

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';

import prisma from '../src/config/prisma.js';
import * as gatePass from '../src/services/gatePass.service.js';
import { recomputeBalance } from '../src/services/inventory.service.js';

const D = (v) => new Prisma.Decimal(v ?? 0);

let live = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  live = true;
} catch {
  live = false;
}
const skipIfNoDb = () => (live ? false : 'no database reachable');

const stamp = Date.now();
let actor;
let po;
let poBefore;
const madePasses = [];

before(async () => {
  if (!live) return;
  const user = await prisma.user.findFirst({ where: { deletedAt: null } });
  actor = { userId: user.id, fullName: `ALLOC test ${user.username}` };

  // An approved PO with something still due, and a vendor to have delivered it.
  const candidates = await prisma.purchaseOrder.findMany({
    where: {
      deletedAt: null,
      approvalStatus: 'APPROVED',
      status: { notIn: ['CANCELLED', 'COMPLETED'] },
      workflowState: { notIn: ['CANCELLED', 'REJECTED'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  po = candidates.find((p) => D(p.orderQty).minus(D(p.receivedQty)).greaterThan(5));
  assert.ok(po, 'seed must provide an approved purchase order with more than 5 still due');
  poBefore = { receivedQty: po.receivedQty, payableQty: po.payableQty, status: po.status };
});

after(async () => {
  if (live) {
    const grns = await prisma.grn.findMany({
      where: { gatePassId: { in: madePasses } },
      select: { id: true, headerId: true, inventoryItemId: true, location: true },
    });
    const grnIds = grns.map((g) => g.id);
    await prisma.$transaction(async (tx) => {
      await tx.approvalHistory.deleteMany({ where: { documentId: { in: grnIds } } });
      const ours = await tx.stockLedger.findMany({ where: { grnId: { in: grnIds } }, select: { id: true } });
      const ourIds = ours.map((r) => r.id);
      await tx.stockLayerConsumption.deleteMany({ where: { ledgerId: { in: ourIds } } });
      await tx.stockLayerConsumption.deleteMany({ where: { layer: { sourceLedgerId: { in: ourIds } } } });
      await tx.stockCostLayer.deleteMany({ where: { sourceLedgerId: { in: ourIds } } });
      await tx.stockLedger.deleteMany({ where: { grnId: { in: grnIds } } });
      await tx.fabricRoll.deleteMany({ where: { grnId: { in: grnIds } } });
      await tx.grn.deleteMany({ where: { id: { in: grnIds } } });
      await tx.grnHeader.deleteMany({ where: { id: { in: [...new Set(grns.map((g) => g.headerId))] } } });
      await tx.gatePassLine.deleteMany({ where: { gatePassId: { in: madePasses } } });
      await tx.gatePass.deleteMany({ where: { id: { in: madePasses } } });
      if (po) await tx.purchaseOrder.update({ where: { id: po.id }, data: poBefore });
      for (const g of grns) {
        if (g.inventoryItemId) await recomputeBalance(tx, g.inventoryItemId, g.location);
      }
    });
  }
  await prisma.$disconnect();
});

/** An inward pass raised at the gate on the vendor alone, not yet allocated. */
async function arrive(suffix) {
  const gp = await gatePass.create(
    {
      gatePassNo: `ALLOC-${stamp}-${suffix}`,
      gatePassDate: new Date().toISOString().slice(0, 10),
      movementTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      type: 'INWARD',
      vendorId: po.vendorId,
      partyName: 'Allocation test',
    },
    actor.userId,
  );
  madePasses.push(gp.id);
  return gp;
}

describe('allocating against a PO is the receipt', { skip: skipIfNoDb() }, () => {
  test('the goods go into stock, the PO counts them and the pass is cleared', async () => {
    const gp = await arrive('OK');
    const res = await gatePass.allocate(
      gp.id,
      { linkedDocNo: po.poId, received: [{ linkedDocNo: po.poId, qty: '3' }] },
      actor,
    );

    assert.ok(res.receipt?.grnNo, 'allocation returns the receipt it posted');
    const grn = await prisma.grn.findFirst({ where: { gatePassId: gp.id } });
    assert.ok(grn, 'a receipt exists on the pass');
    assert.equal(grn.billNo, gp.gatePassNo, 'the gate pass number stands in for the bill');
    assert.ok(D(grn.receivingQty).equals(3));

    const ledger = await prisma.stockLedger.aggregate({ where: { grnId: grn.id }, _sum: { qtyIn: true } });
    assert.ok(D(ledger._sum.qtyIn).equals(3), 'three units came into stock');

    const after = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    assert.ok(D(after.receivedQty).equals(D(poBefore.receivedQty).plus(3)), 'the PO counts the receipt');

    const pass = await prisma.gatePass.findUnique({ where: { id: gp.id } });
    assert.equal(pass.status, 'CLEARED');
    assert.ok(D(pass.receivedQty).equals(3));
  });

  test('a refused receipt leaves the pass unallocated and the stock untouched', async () => {
    const gp = await arrive('REFUSED');
    const before = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    const huge = D(before.orderQty).times(10).toFixed(4);

    await assert.rejects(
      gatePass.allocate(gp.id, { linkedDocNo: po.poId, received: [{ linkedDocNo: po.poId, qty: huge }] }, actor),
      /tolerance|over/i,
    );

    const pass = await prisma.gatePass.findUnique({ where: { id: gp.id }, include: { extraLines: true } });
    assert.equal(pass.linkedDocNo, null, 'the allocation was undone');
    assert.equal(pass.purchaseOrderId, null);
    assert.equal(pass.allocatedAt, null);
    assert.equal(pass.status, 'PENDING');
    assert.equal(await prisma.grn.count({ where: { gatePassId: gp.id } }), 0, 'no receipt was left behind');

    const after = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    assert.ok(D(after.receivedQty).equals(D(before.receivedQty)), 'the PO did not move');
  });
});
