# AI Connect order desk

An order desk for a made-up shop, where one approved refund stays one refund even when the connection drops and the browser sends it again.

![The assistant lists the orders. A first refund is declined and nothing changes. Then the connection is set to drop, the refund is approved, and the page shows 2 refund requests received and 1 refund recorded.](docs/order-desk.gif)

*Scripted demo. No AI model answers in this recording. [The same recording as MP4](docs/order-desk.mp4).*

The chat is [TensorPass AI Connect](https://github.com/tensorpass/aiconnect), so the assistant runs on the visitor's own AI account and this project needs no API key.

## What happens

1. You ask for a refund. A card asks you to approve it.
2. You approve once. The page sends one request.
3. The server saves the refund, then the connection drops before the answer.
4. The browser sends the same request again by itself. The chat shows nothing of this.
5. The server finds the refund it already saved and returns it.

| Server | Requests received | Refunds recorded | The chat said |
| --- | --- | --- | --- |
| With the rule (this project) | 2 | **1** | A-1001 has one refund: $18.00, refund number 1. It was already saved, so this request changed nothing. |
| `UNIQUE` and `ON CONFLICT` both removed, for comparison | 2 | **2** | Done. A-1001 is refunded: $18.00, refund number 1. |

Each row gave the same result in 5 runs out of 5, in the Chromium 161 that Playwright installs. The second row comes from a copy with `UNIQUE` and the `ON CONFLICT` clause both removed from `server/orders.ts`. Take out only one of them and the desk fails with a database error instead. The chat there reports one refund while the shop has paid two.

The number of requests is the browser's choice. TensorPass has seen three. So the tests check for one refund, not for an exact number of repeats by the browser.

## Run it

You need [Node.js 26](https://nodejs.org).

```sh
git clone https://github.com/mituso89/aiconnect-order-desk.git && cd aiconnect-order-desk
npm ci
npm start
```

- **Scripted mode:** open <http://localhost:4720/?demo=scripted>. A small script plays the part of the AI account, so it needs no account and costs nothing. A label on the page says so.
- **Live mode:** open <http://localhost:4720>. The chat offers to connect AI Wallet or to sign in with OpenRouter. Its answers then use that account, and may cost money there.

To see the repeat, turn on "Drop the connection after the next refund", ask for a refund and approve it. To start again with no refunds, restart the server.

**No real AI model has been tried with this project yet.** Everything shown here ran in scripted mode.

## How it works

```
browser page ── <aiconnect-chat> ── AI Wallet or OpenRouter, or the scripted wallet
     │                 │
     │                 │ approval card for each refund
     │ GET /api/desk   │ POST /api/mcp
     ▼                 ▼
one Node server ── order rules ── SQLite in memory, one desk per browser
```

The server gives the assistant three tools over MCP, the protocol AI Connect reads tools from.

| Tool | What it does | Asks first |
| --- | --- | --- |
| `find_orders` | Finds orders by number, customer or item | No |
| `get_order` | Reads one order and its refund | No |
| `refund_order` | Refunds a delivered order in full | Always |

There is no build step. Node runs the TypeScript files as they are, and SQLite is part of Node.

## What keeps a refund single

**The card asks the user.** It shows what the assistant wants to do, and nothing is sent until you approve. It runs in the page, so it is not a security check. It also cannot see the repeat, because the browser sends that below the page.

**The server protects the data.** The refunds table allows one row per order:

```sql
order_id TEXT NOT NULL UNIQUE REFERENCES orders(id)
```

A refund is written with `ON CONFLICT (order_id) DO NOTHING`, and the server then returns the row that exists. A repeat gets the first refund back instead of an error.

This works because a shop order here is refunded once, in full. If your action may rightly happen twice, such as two equal orders from one customer, you need a key that names each approved action. The PR under [Credits](#credits) adds one to AI Connect. The published version used here, 0.1.27, does not send it yet.

If every answer is lost, the assistant is told to read the order before it says anything else.

## Tests

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

- `npm test` runs 16 tests of the refund rules, the MCP tools and the server. One of them writes a second refund straight into the database and checks that the database refuses it.
- `npm run test:browser` runs 12 tests in Chromium: streaming, Stop, Approve, Decline, three kinds of lost answer, the same request sent twice, the switch, the scripted label, and the page without a wallet.

The same commands, with `npm audit`, are in [the CI file](.github/workflows/ci.yml).

`npm run record` makes the recording again. It needs `ffmpeg`.

## Limits

- The shop, its customers and its orders are made up. No money moves.
- There is no login. Each browser gets its own desk through a cookie.
- Data lives in memory until the server stops.
- The server listens on your own computer only. It is a demo, not a service to put online.
- It has not been tried in Firefox or Safari.

## Credits

- [TensorPass AI Connect](https://github.com/tensorpass/aiconnect) provides the chat, the approval card and the tool client.
- TensorPass described the repeated request, and a key for it, in [PR 1361](https://github.com/tensorpass/aiconnect/pull/1361). [Issue 940](https://github.com/tensorpass/aiconnect/issues/940) covers a lost answer that reads as a failure. This project shows that behaviour in a small app. It did not discover it.

This is an independent project, not made by TensorPass.

## AI assistance

Claude Code (Claude Opus 5.6) wrote the code, the tests and this text, and ran the tests. The recording uses a scripted wallet, so no AI model answers in it.

## Licence

[MIT](LICENSE)
