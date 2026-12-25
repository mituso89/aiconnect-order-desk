import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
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

test('an address that is not valid gets 400, and the server keeps running', { timeout: 5_000 }, async () => {
  assert.equal((await fetch(`${origin}//`)).status, 400);
  assert.equal((await fetch(`${origin}/`)).status, 200);
});
