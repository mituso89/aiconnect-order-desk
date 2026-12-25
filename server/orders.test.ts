import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrderDesk, RefundRefused, openDatabase } from './orders.ts';

test('finds orders by number, customer or item', () => {
  const orders = new OrderDesk();
  assert.equal(orders.find().length, 5);
  for (const query of ['A-1002', 'ruiz', 'desk lamp']) {
    assert.deepEqual(orders.find(query).map((order) => order.id), ['A-1002']);
  }
  assert.deepEqual(orders.find('piano'), []);
});

test('refunds a delivered order for its full amount', () => {
  const orders = new OrderDesk();
  assert.deepEqual(orders.refund('A-1001', 'Arrived broken'), {
    number: 1, order: 'A-1001', cents: 1800, reason: 'Arrived broken', state: 'recorded',
  });
  assert.equal(orders.get('A-1001')?.refund?.cents, 1800);
});

test('the same refund twice gives one row and the first refund back', () => {
  const orders = new OrderDesk();
  const first = orders.refund('A-1001', 'Arrived broken');
  const second = orders.refund('A-1001', 'Asked again');
  assert.deepEqual(second, { ...first, state: 'already refunded, nothing changed' });
  assert.equal(orders.refunds().length, 1);
});

test('two different orders get two refunds', () => {
  const orders = new OrderDesk();
  orders.refund('A-1001', 'Arrived broken');
  orders.refund('A-1002', 'Wrong colour');
  assert.deepEqual(orders.refunds().map((refund) => refund.order), ['A-1001', 'A-1002']);
});

test('refuses an order that is not delivered', () => {
  const orders = new OrderDesk();
  for (const id of ['A-1003', 'A-1005']) {
    assert.throws(() => orders.refund(id, 'Changed my mind'), RefundRefused);
  }
  assert.equal(orders.refunds().length, 0);
});

test('refuses an order that does not exist', () => {
  assert.throws(() => new OrderDesk().refund('A-9999', 'Arrived broken'), /There is no order A-9999/);
});

test('control: the database constraint itself refuses a second refund row', () => {
  const database = openDatabase();
  const insert = database.prepare(`INSERT INTO refunds (order_id, cents, reason) VALUES ('A-1001', 1800, 'Raw insert')`);
  insert.run();
  assert.throws(() => insert.run(), /UNIQUE constraint failed: refunds\.order_id/);
  assert.equal(new OrderDesk(database).refunds().length, 1);
});
