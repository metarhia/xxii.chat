import { queryPage } from './query-pages.js';

const CHANGE = 'chat-change';
const BLOCK = 256;
const PAGE = 64;

const blockOf = (seq) => Math.floor((seq - 1) / BLOCK);

const savePast = async (products, scope, target, positions) => {
  const blocks = Map.groupBy(positions, blockOf);
  for (const [block, added] of blocks) {
    const change = `${target}:${block}`;
    const known = await products.data(CHANGE, scope, change);
    const all = new Set(known?.seqs);
    for (const seq of added) all.add(seq);
    if (all.size === known?.seqs.length) continue;
    const seqs = [...all].sort((a, b) => a - b);
    await products.set(CHANGE, scope, change, { change, seqs });
  }
};

const pastOf = async function* (storage, scope, target) {
  const query = { entity: CHANGE, scope, sort: 'change', limit: PAGE };
  const lt = `${target}:~`;
  let gt = `${target}:`;
  while (true) {
    const where = { change: { gt, lt } };
    const page = await queryPage(storage, { ...query, where }, {});
    for (const item of page.items) yield item.data;
    if (page.items.length < PAGE) return;
    gt = page.items.at(-1).data.change;
  }
};

const dropPast = async (storage, products, scope, target, below, erase) => {
  for await (const { change, seqs } of pastOf(storage, scope, target)) {
    const kept = [];
    for (const seq of seqs) {
      if (seq >= below) kept.push(seq);
      else if (erase) await erase(seq);
    }
    if (kept.length === 0) {
      await products.drop(CHANGE, scope, change);
    } else if (kept.length < seqs.length) {
      await products.set(CHANGE, scope, change, { change, seqs: kept });
    }
  }
};

export { savePast, pastOf, dropPast };
