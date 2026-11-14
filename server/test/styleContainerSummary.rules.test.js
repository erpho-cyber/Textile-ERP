/**
 * Style & Container Summary - which container a record belongs to, how rows
 * are grouped, and who sees which stage. No database.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { D } from '../src/utils/figures.js';
import {
  NO_CONTAINER, NO_STYLE, STAGES, containerIndex, summarise, visibleStages,
} from '../src/services/styleContainerSummary.service.js';

describe('which container', () => {
  const containerOf = containerIndex(
    [
      { orderId: 'O1', styleId: 'S1', containerNo: 'cn-91' },
      { orderId: 'O1', styleId: 'S2', containerNo: 'CN-92' },
      { orderId: 'O1', styleId: 'S2', containerNo: 'CN-91' },
      { orderId: 'O2', styleId: null, containerNo: 'CN-95' },
    ],
    [{ id: 'O3', containerNo: 'CN-99' }],
  );

  test("a document's own container wins", () => {
    assert.equal(containerOf(' cn-50 ', 'O1', 'S1'), 'CN-50');
  });
  test('else the order and style plan', () => {
    assert.equal(containerOf(null, 'O1', 'S1'), 'CN-91');
  });
  test('two containers for one order and style are counted together, not guessed', () => {
    assert.equal(containerOf(null, 'O1', 'S2'), 'CN-91 + CN-92');
  });
  test('else the order, then the buyer order itself', () => {
    assert.equal(containerOf(null, 'O2', 'S9'), 'CN-95');
    assert.equal(containerOf(null, 'O3', 'S1'), 'CN-99');
  });
  test('nothing known', () => {
    assert.equal(containerOf(null, 'O4', 'S1'), NO_CONTAINER);
    assert.equal(containerOf(null, null, null), NO_CONTAINER);
  });
});

describe('grouping', () => {
  const all = visibleStages(() => true);
  const m = (stage, styleId, container, qty, uom = 'Mtrs') => ({
    stage, styleId, styleNo: styleId, container, orderNo: 'SO-1', qty: D(qty), uom,
  });
  const movements = [
    m('purchased', 'S1', 'CN-91', 4300),
    m('purchased', 'S1', 'CN-91', 50, 'Kgs'),
    m('received', 'S1', 'CN-91', 4000),
    m('toCutting', 'S1', 'CN-91', 3000),
    m('purchased', 'S2', 'CN-92', 100),
    m('received', 'S2', 'CN-92', 120),
    m('ordered', 'S2', 'CN-92', 500, 'Pcs'),
    m('dispatched', 'S2', 'CN-92', 200, 'Pcs'),
    m('inStore', null, NO_CONTAINER, 10),
  ];

  test('style-wise sums per unit, and works out the balances', () => {
    const { rows } = summarise(movements, 'style', all);
    const s1 = rows.find((r) => r.key === 'S1');
    assert.deepEqual(s1.values.purchased, [{ uom: 'Mtrs', qty: '4300' }, { uom: 'Kgs', qty: '50' }]);
    assert.deepEqual(s1.values.pendingSupply, [{ uom: 'Mtrs', qty: '300' }, { uom: 'Kgs', qty: '50' }]);
    assert.deepEqual(s1.related, ['CN-91']);
    const s2 = rows.find((r) => r.key === 'S2');
    assert.deepEqual(s2.values.pendingSupply, [], 'received over purchase is not a negative pending');
    assert.deepEqual(s2.values.toDispatch, [{ uom: 'Pcs', qty: '300' }]);
  });

  test('container-wise, with no-container last, and totals over everything', () => {
    const { rows, totals } = summarise(movements, 'container', all);
    assert.deepEqual(rows.map((r) => r.label), ['CN-91', 'CN-92', NO_CONTAINER]);
    assert.deepEqual(rows[0].related, ['S1']);
    assert.deepEqual(totals.purchased, [{ uom: 'Mtrs', qty: '4400' }, { uom: 'Kgs', qty: '50' }]);
  });

  test('a record with no style has a row of its own', () => {
    const { rows } = summarise(movements, 'style', all);
    assert.equal(rows.find((r) => r.key === '').label, NO_STYLE);
  });
});

describe('who sees which stage', () => {
  test('each stage needs its own register, a balance needs both of its parts', () => {
    const has = (c) => ['PURCHASE_ORDER.VIEW', 'DISPATCH.VIEW', 'BUYER_ORDER.VIEW'].includes(c);
    assert.deepEqual(visibleStages(has).map((s) => s.key), ['purchased', 'ordered', 'dispatched', 'toDispatch']);
  });
  test('nobody holding nothing sees anything', () => {
    assert.deepEqual(visibleStages(() => false), []);
  });
  test('every stage is either guarded or derived from guarded ones', () => {
    for (const s of STAGES) assert.ok(s.permission || s.from?.length === 2, s.key);
  });
});
