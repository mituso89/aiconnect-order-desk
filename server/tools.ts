import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefundRefused } from './orders.ts';
import type { OrderDesk } from './orders.ts';

export interface RefundRequest {
  order: string;
  outcome: string;
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
const CHANGES_DATA = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const orderNumber = z.string().describe('The order number, such as A-1001.');

function answer(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

function refusal(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function refund(orders: OrderDesk, order: string, reason: string) {
  try {
    const result = orders.refund(order, reason);
    return { outcome: result.state, result: answer(result) };
  } catch (error) {
    if (error instanceof RefundRefused) {
      return { outcome: `refused: ${error.message}`, result: refusal(error.message) };
    }
    throw error;
  }
}

export function toolServer(orders: OrderDesk, beforeRefundAnswer: (request: RefundRequest) => Promise<void>) {
  const server = new McpServer({ name: 'order-desk', version: '1.0.0' });

  server.registerTool('find_orders', {
    title: 'Find orders',
    description: 'Find orders by number, customer or item. Leave the query out to list every order.',
    inputSchema: z.strictObject({ query: z.string().optional() }),
    annotations: READ_ONLY,
  }, ({ query }) => answer(orders.find(query)));

  server.registerTool('get_order', {
    title: 'Read an order',
    description: 'Read one order and its refund, if it has one. Use it to check whether a refund went through.',
    inputSchema: z.strictObject({ order: orderNumber }),
    annotations: READ_ONLY,
  }, ({ order }) => {
    const found = orders.get(order);
    return found ? answer(found) : refusal(`There is no order ${order}.`);
  });

  server.registerTool('refund_order', {
    title: 'Refund an order',
    description: 'Refund the full amount of a delivered order. An order is refunded once: a repeat returns the refund that exists.',
    inputSchema: z.strictObject({ order: orderNumber, reason: z.string().trim().min(1).max(200) }),
    annotations: CHANGES_DATA,
  }, async ({ order, reason }) => {
    const { outcome, result } = refund(orders, order, reason);
    await beforeRefundAnswer({ order, outcome });
    return result;
  });

  return server;
}
