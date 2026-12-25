import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json } from 'node:stream/consumers';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { OrderDesk } from './orders.ts';
import { toolServer } from './tools.ts';
import type { RefundRequest } from './tools.ts';

const FAULTS = ['none', 'drop-once', 'drop-always', 'cut-body'] as const;
type Fault = typeof FAULTS[number];

interface ReceivedRequest extends RefundRequest {
  answered: boolean;
}

interface Desk {
  orders: OrderDesk;
  received: ReceivedRequest[];
  fault: Fault;
}

const PUBLIC_FILES = new URL('../public/', import.meta.url);
const ELEMENTS_FILES = new URL('./', import.meta.resolve('@tensorpass/aiconnect-elements/aiconnect-elements.js'));
const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
};

function deskId(request: IncomingMessage, response: ServerResponse): string {
  const known = /(?:^|; )desk=([\w-]{1,64})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
  if (known) {
    return known;
  }
  const id = randomUUID();
  response.setHeader('set-cookie', `desk=${id}; Path=/; HttpOnly; SameSite=Strict`);
  return id;
}

async function loseAnswer(fault: Fault, response: ServerResponse) {
  const closed = once(response, 'close');
  if (fault === 'cut-body') {
    response.writeHead(200, { 'content-type': 'application/json' }).write('{', () => response.destroy());
  } else {
    response.destroy();
  }
  await closed;
}

async function declineNewerProtocol(request: IncomingMessage, response: ServerResponse) {
  const { id } = await json(request) as { id: number | string };
  const error = { code: ErrorCode.MethodNotFound, message: 'Method not found' };
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, error }));
}

async function serveMcp(request: IncomingMessage, response: ServerResponse, desk: Desk) {
  if (request.headers['mcp-method'] === 'server/discover') {
    await declineNewerProtocol(request, response);
    return;
  }
  const tools = toolServer(desk.orders, async (refundRequest) => {
    const { fault } = desk;
    desk.received.push({ ...refundRequest, answered: fault === 'none' });
    if (fault === 'none') {
      return;
    }
    if (fault !== 'drop-always') {
      desk.fault = 'none';
    }
    await loseAnswer(fault, response);
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => void tools.close());
  await tools.connect(transport);
  await transport.handleRequest(request, response);
}

function serveDesk(response: ServerResponse, { orders, received, fault }: Desk) {
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    .end(JSON.stringify({ orders: orders.find(), refunds: orders.refunds(), received, fault }));
}

function setFault(url: URL, response: ServerResponse, desk: Desk) {
  const fault = FAULTS.find((name) => name === url.searchParams.get('mode'));
  if (fault) {
    desk.fault = fault;
  }
  response.writeHead(fault ? 204 : 400).end();
}

async function serveFile(path: string, response: ServerResponse) {
  const [, folder, name, extension] = /^\/(elements\/)?([\w-]+)\.(html|js|css|svg)$/.exec(path) ?? [];
  const file = name && new URL(`${name}.${extension}`, folder ? ELEMENTS_FILES : PUBLIC_FILES);
  const body = file && await readFile(file).catch(() => null);
  if (!body) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': CONTENT_TYPES[extension] }).end(body);
}

export function deskServer() {
  const desks = new Map<string, Desk>();

  function deskOf(id: string): Desk {
    const desk = desks.get(id) ?? { orders: new OrderDesk(), received: [], fault: 'none' };
    desks.set(id, desk);
    return desk;
  }

  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const route = `${request.method} ${url.pathname}`;
    try {
      const id = deskId(request, response);
      if (url.pathname === '/api/mcp') {
        await serveMcp(request, response, deskOf(id));
      } else if (route === 'GET /api/desk') {
        serveDesk(response, deskOf(id));
      } else if (route === 'POST /api/fault') {
        setFault(url, response, deskOf(id));
      } else {
        await serveFile(url.pathname === '/' ? '/index.html' : url.pathname, response);
      }
    } catch (error) {
      console.error(error);
      response.destroy();
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4720);
  deskServer().listen(port, 'localhost', () => console.log(`Order desk: http://localhost:${port}`));
}
