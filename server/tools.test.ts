import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { McpToolSource } from '@tensorpass/aiconnect/mcp';
import { deskServer } from './server.ts';

const server = deskServer();
let origin: string;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  server.closeAllConnections();
});

function openDesk(id: string) {
  const asVisitor = (url: string | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', `desk=${id}`);
    return fetch(url, { ...init, headers });
  };
  return {
    tools: new McpToolSource(`${origin}/api/mcp`, 'test', { fetch: asVisitor }),
    state: async () => (await asVisitor(`${origin}/api/desk`)).json(),
    setFault: (mode: string) => asVisitor(`${origin}/api/fault?mode=${mode}`, { method: 'POST' }),
  };
}

test('lists three tools, and only the refund changes data', async () => {
  const tools = await openDesk('list').tools.listTools();
  assert.deepEqual(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint]), [
    ['find_orders', true], ['get_order', true], ['refund_order', false],
  ]);
  assert.equal(tools[2].annotations?.destructiveHint, true);
});

test('finds and reads orders', async () => {
  const { tools } = openDesk('read');
  assert.match(String(await tools.callTool('find_orders', { query: 'mug' })), /"id":"A-1001"/);
  assert.match(String(await tools.callTool('get_order', { order: 'A-1001' })), /"refund":null/);
  assert.match(String(await tools.callTool('get_order', { order: 'A-9999' })), /There is no order A-9999/);
});

test('refunds an order, and a repeat returns the same refund', async () => {
  const { tools, state } = openDesk('refund');
  const refund = { order: 'A-1001', reason: 'Arrived broken' };
  assert.match(String(await tools.callTool('refund_order', refund)), /"number":1.*"state":"recorded"/);
  assert.match(String(await tools.callTool('refund_order', refund)), /"number":1.*nothing changed/);
  const { refunds, received } = await state();
  assert.equal(refunds.length, 1);
  assert.equal(received.length, 2);
});

test('refuses a refund for an order that is still on its way', async () => {
  const { tools, state } = openDesk('refused');
  assert.match(String(await tools.callTool('refund_order', { order: 'A-1003', reason: 'Late' })), /^Tool error: .*shipped/);
  assert.equal((await state()).refunds.length, 0);
});

test('refuses a partial amount instead of refunding in full', async () => {
  const { tools, state } = openDesk('partial');
  const partial = { order: 'A-1001', reason: 'Small scratch', cents: 500 };
  assert.match(String(await tools.callTool('refund_order', partial)), /^Tool error: /);
  assert.equal((await state()).refunds.length, 0);
});

for (const fault of ['drop-always', 'cut-body']) {
  test(`a lost answer (${fault}) fails for the caller and leaves one refund`, async () => {
    const { tools, state, setFault } = openDesk(fault);
    await tools.listTools();
    await setFault(fault);
    await assert.rejects(tools.callTool('refund_order', { order: 'A-1001', reason: 'Arrived broken' }));
    const { refunds, received } = await state();
    assert.equal(refunds.length, 1);
    assert.equal(received[0].answered, false);
  });
}

test('each visitor has a separate desk', async () => {
  await openDesk('first').tools.callTool('refund_order', { order: 'A-1001', reason: 'Arrived broken' });
  assert.equal((await openDesk('second').state()).refunds.length, 0);
});
