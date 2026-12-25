(() => {
  const LINK = { connected: true, providerName: 'Scripted demo', model: 'no-model' };
  const WORD_DELAY_MS = 60;
  const DEFAULT_ORDER = 'A-1001';

  const requests = [];
  let stopped = 0;

  function pause(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
  }

  function money(cents) {
    return `$${(cents / 100).toFixed(2)}`;
  }

  function jsonIn(content) {
    try {
      return JSON.parse(content.match(/[[{].*[\]}]/s)[0]);
    } catch {
      return null;
    }
  }

  function toolCall(name, args) {
    return { toolCall: { id: `call-${requests.length}`, name, arguments: args } };
  }

  function describeOrders(orders) {
    const ids = (status) => orders.filter((order) => order.status === status).map((order) => order.id).join(', ');
    return `There are ${orders.length} orders. Delivered: ${ids('delivered')}. Shipped: ${ids('shipped')}. `
      + `Packed: ${ids('packed')}. Only delivered orders can be refunded.`;
  }

  function afterRefund(content, order) {
    const refund = jsonIn(content);
    if (/declined/i.test(content)) {
      return { text: `Understood. I did not refund ${order}.` };
    }
    if (refund?.state === 'recorded') {
      return { text: `Done. ${order} is refunded: ${money(refund.cents)}, refund number ${refund.number}.` };
    }
    if (refund?.state) {
      return { text: `${order} has one refund: ${money(refund.cents)}, refund number ${refund.number}. `
        + 'It was already saved, so this request changed nothing.' };
    }
    if (/cannot be refunded|There is no order/.test(content)) {
      return { text: `The desk refused: ${content.replace(/<[^>]+>/g, '').replace('Tool error:', '').trim()}` };
    }
    return toolCall('get_order', { order });
  }

  function afterReading(content, order) {
    const refund = jsonIn(content)?.refund;
    return { text: refund
      ? `The answer to the refund got lost, so I read the order again. ${order} has one refund: ${money(refund.cents)}.`
      : `I read ${order}. It has no refund.` };
  }

  function nextStep(messages) {
    const last = messages.at(-1);
    const content = String(last.content);
    const question = String(messages.findLast((message) => message.role === 'user').content);
    const order = question.match(/A-\d{4}/i)?.[0].toUpperCase() ?? DEFAULT_ORDER;
    if (last.role !== 'tool') {
      return /refund/i.test(question)
        ? toolCall('refund_order', { order, reason: /broken/i.test(question) ? 'Arrived broken' : 'Customer asked for a refund' })
        : toolCall('find_orders', {});
    }
    if (last.name === 'refund_order') {
      return afterRefund(content, order);
    }
    return last.name === 'get_order' ? afterReading(content, order) : { text: describeOrders(jsonIn(content) ?? []) };
  }

  async function chat(params, onEvent, signal) {
    requests.push(structuredClone(params));
    const step = nextStep(params.messages);
    if (step.toolCall) {
      return {
        message: { role: 'assistant', content: '', toolCalls: [step.toolCall] }, finishReason: 'toolCalls', model: LINK.model,
      };
    }
    onEvent?.({ kind: 'start', providerName: LINK.providerName, model: LINK.model });
    try {
      for (const word of step.text.split(/(?<= )/)) {
        await pause(WORD_DELAY_MS, signal);
        onEvent?.({ kind: 'text', delta: word });
      }
    } catch (error) {
      stopped += 1;
      throw error;
    }
    return { message: { role: 'assistant', content: step.text }, finishReason: 'stop', model: LINK.model };
  }

  window.aiwallet = {
    isAIWallet: true,
    scripted: true,
    host: 'extension',
    requests,
    get stopped() {
      return stopped;
    },
    onLink: () => () => undefined,
    async request(method, params, onEvent, signal) {
      if (method === 'status' || method === 'connect') {
        return LINK;
      }
      return method === 'chat' ? chat(params, onEvent, signal) : {};
    },
  };
})();
