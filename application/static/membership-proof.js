import { fail } from './canonical.js';
import { MAX_PROOF_EVENTS } from './membership-cache.js';

const PAGE = MAX_PROOF_EVENTS;

const isText = (value) => typeof value === 'string';

const checkChain = (chain) => {
  const isShape =
    isText(chain?.genesis) &&
    Array.isArray(chain.events) &&
    chain.events.every(isText);
  if (!isShape) fail('proof/shape');
};

const proofOf = async (genesis, store) => {
  const { head } = await store.status();
  const events = await store.historyTo(head);
  if (events.length > PAGE) fail('proof/size');
  return { genesis, events };
};

const chainOf = async (genesis, store) => {
  const { head } = await store.status();
  return { genesis, events: await store.historyTo(head) };
};

const learnChain = async (cache, chain) => {
  checkChain(chain);
  const { events } = chain;
  const first = await cache.learn({
    genesis: chain.genesis,
    events: events.slice(0, PAGE),
  });
  for (let at = PAGE; at < events.length; at += PAGE) {
    await first.store.submitChain(events.slice(at, at + PAGE));
  }
  return first;
};

export { PAGE, checkChain, proofOf, chainOf, learnChain };
