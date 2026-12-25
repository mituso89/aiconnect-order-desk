const POLL_MS = 500;
const scripted = new URLSearchParams(location.search).get('demo') === 'scripted';
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const find = (id) => document.getElementById(id);
const dropSwitch = find('drop');

let drawn = '';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: reject });
    document.head.append(script);
  });
}

function element(tag, text, className = '') {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

function orderRow({ id, customer, item, cents, status }, refunded) {
  const row = document.createElement('tr');
  const state = document.createElement('td');
  state.append(element('span', refunded ? 'refunded' : status, `status ${refunded ? 'refunded' : status}`));
  row.append(element('td', id, 'number'), element('td', customer, 'customer'), element('td', item, 'item'),
    element('td', money.format(cents / 100), 'amount'), state);
  return row;
}

function receivedLine({ order, outcome, answered }) {
  const line = element('li', '');
  line.append(element('span', `${order}: ${outcome}`),
    element('span', answered ? 'Answer sent' : 'Connection dropped before the answer', answered ? 'note' : 'note lost'));
  return line;
}

function refundLine({ number, order, cents, reason }) {
  const line = element('li', '');
  line.append(element('span', `${order}: ${money.format(cents / 100)}`), element('span', `Refund ${number}. ${reason}`, 'note'));
  return line;
}

function drawCount(name, count, unit) {
  find(`${name}-count`).textContent = count;
  find(`${name}-unit`).textContent = count === 1 ? unit : `${unit}s`;
}

function draw({ orders, refunds, received, fault }) {
  const refunded = new Set(refunds.map((refund) => refund.order));
  find('orders').replaceChildren(...orders.map((order) => orderRow(order, refunded.has(order.id))));
  find('received').replaceChildren(...received.map(receivedLine));
  find('refunds').replaceChildren(...refunds.map(refundLine));
  drawCount('received', received.length, 'refund request');
  drawCount('refund', refunds.length, 'refund');
  dropSwitch.checked = fault === 'drop-once';
}

async function refresh() {
  const response = await fetch('/api/desk');
  const state = await response.text();
  if (response.ok && state !== drawn) {
    drawn = state;
    draw(JSON.parse(state));
  }
}

async function keepFresh() {
  await refresh().catch(() => undefined);
  setTimeout(keepFresh, POLL_MS);
}

dropSwitch.addEventListener('change', () => {
  fetch(`/api/fault?mode=${dropSwitch.checked ? 'drop-once' : 'none'}`, { method: 'POST' });
});

find('mode').textContent = scripted
  ? 'Scripted demo. No AI model answers here.'
  : 'Answers come from your own AI account.';
find('mode').classList.toggle('scripted', scripted);
document.querySelector('aiconnect-chat').approval = { mode: 'ask', rules: [{ tool: 'refund_order', effect: 'ask' }] };

keepFresh();
if (scripted) {
  await loadScript('/scriptedWallet.js');
}
await loadScript('/elements/aiconnect-elements.js');
