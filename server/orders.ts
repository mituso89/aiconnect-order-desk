import { DatabaseSync } from 'node:sqlite';

export interface Order {
  id: string;
  customer: string;
  item: string;
  cents: number;
  status: 'packed' | 'shipped' | 'delivered';
}

export interface Refund {
  number: number;
  order: string;
  cents: number;
  reason: string;
}

export interface RefundResult extends Refund {
  state: 'recorded' | 'already refunded, nothing changed';
}

export class RefundRefused extends Error {}

const SEED: Order[] = [
  { id: 'A-1001', customer: 'Mara Lind', item: 'Blue enamel mug', cents: 1800, status: 'delivered' },
  { id: 'A-1002', customer: 'Tomas Ruiz', item: 'Oak desk lamp', cents: 7400, status: 'delivered' },
  { id: 'A-1003', customer: 'Ines Okafor', item: 'Wool throw', cents: 5200, status: 'shipped' },
  { id: 'A-1004', customer: 'Jonas Peel', item: 'Cork notice board', cents: 2650, status: 'delivered' },
  { id: 'A-1005', customer: 'Aiko Brandt', item: 'Linen apron', cents: 3400, status: 'packed' },
];

export function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      customer TEXT NOT NULL,
      item TEXT NOT NULL,
      cents INTEGER NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE refunds (
      number INTEGER PRIMARY KEY,
      order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
      cents INTEGER NOT NULL,
      reason TEXT NOT NULL
    );
  `);
  const insert = database.prepare('INSERT INTO orders VALUES (:id, :customer, :item, :cents, :status)');
  SEED.forEach((order) => insert.run({ ...order }));
  return database;
}

export class OrderDesk {
  readonly #database: DatabaseSync;

  constructor(database = openDatabase()) {
    this.#database = database;
  }

  find(query = ''): Order[] {
    return this.#database
      .prepare(`SELECT * FROM orders WHERE id || ' ' || customer || ' ' || item LIKE ? ORDER BY id`)
      .all(`%${query.trim()}%`) as unknown as Order[];
  }

  get(id: string): (Order & { refund: Refund | null }) | undefined {
    const order = this.#database.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Order | undefined;
    return order && { ...order, refund: this.refunds().find((refund) => refund.order === id) ?? null };
  }

  refunds(): Refund[] {
    return this.#database
      .prepare('SELECT number, order_id AS "order", cents, reason FROM refunds ORDER BY number')
      .all() as unknown as Refund[];
  }

  refund(id: string, reason: string): RefundResult {
    const order = this.get(id);
    if (!order) {
      throw new RefundRefused(`There is no order ${id}.`);
    }
    if (order.status !== 'delivered') {
      throw new RefundRefused(`Order ${id} is ${order.status}, not delivered, so it cannot be refunded.`);
    }
    const { changes } = this.#database
      .prepare('INSERT INTO refunds (order_id, cents, reason) VALUES (?, ?, ?) ON CONFLICT (order_id) DO NOTHING')
      .run(id, order.cents, reason);
    const refund = this.get(id)!.refund!;
    return { ...refund, state: changes === 1 ? 'recorded' : 'already refunded, nothing changed' };
  }
}
