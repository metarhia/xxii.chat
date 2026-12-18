const ENTITY = 'chat-listed';
const SCOPE = 'local:catalogue';
const LOCAL = { sync: 'local' };
const OPEN = /^chat:open:[\w-]{22}$/;
const PAGE = 64;

const { fail } = lib.shared;

const isOpen = (value) => typeof value === 'string' && OPEN.test(value);
const isAfter = (value) => value === '' || isOpen(value);

// Open chats the node shows; its administrator adds or hides them
({
  errors: {
    'auth/required': 'Authentication is required',
    'admission/required': 'This node does not serve this account',
    'chats/invalid': 'Invalid request',
    'chats/unknown': 'No such chat',
  },

  async catalogue(client, args) {
    try {
      const { after = '', limit = PAGE } = args ?? {};
      const isLimit = Number.isSafeInteger(limit) && limit > 0;
      if (!isAfter(after) || !isLimit || limit > PAGE) {
        return fail('chats/invalid');
      }
      const { storage, productRecord } = db.globalstorage;
      const where = { chat: { gt: after } };
      const query = { entity: ENTITY, scope: SCOPE, where, sort: 'chat' };
      const { items } = await storage.query({ ...query, limit });
      const chats = [];
      for (const item of items) {
        chats.push(await domain.catalogue.cardOf(productRecord(item).data));
      }
      const next = items.length === limit ? chats.at(-1).chat : null;
      return { chats, next };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async cardOf({ chat }) {
    const group = await domain.chats.groupOf(chat);
    const { shownAs } = domain.chats.library().entry;
    const writers = group?.founding?.writers ?? 'all';
    const shown = shownAs({ scope: chat, writers });
    const about = group?.about?.op ?? null;
    return { chat, shown, about };
  },

  async list(client, args) {
    try {
      const { chat, shown } = args ?? {};
      if (!isOpen(chat) || typeof shown !== 'boolean') {
        return fail('chats/invalid');
      }
      const group = await domain.chats.groupOf(chat);
      if (group?.founding === undefined) return fail('chats/unknown');
      if (!shown) {
        await domain.chats.drop(ENTITY, SCOPE, chat);
        return true;
      }
      const { products } = db.globalstorage;
      const data = { chat, at: Date.now() };
      await products.set(ENTITY, SCOPE, chat, data, LOCAL);
      return true;
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },
});
