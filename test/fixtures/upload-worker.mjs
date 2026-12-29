import { MetacomProxy } from '/metacom.js';

const { searchParams } = new URL(self.location.href);
const port = searchParams.get('port');
const restore = Promise.withResolvers();
const proxy = new MetacomProxy({
  url: `ws://127.0.0.1:${port}/`,
  localStreams: true,
  localIntrospection: true,
  maxUnclaimedStreams: 1,
  forwards: (unit) => unit === 'video' || unit === 'globalstorage',
  ready: () => proxy.open(),
  restore: () => restore.promise,
});

const read = async (context, id) => {
  const blob = await context.getStream(id).toBlob();
  return blob.text();
};

const install = () =>
  proxy.register('protectedfiles', {
    hold: async ({ stream }, context) => ({
      local: await read(context, stream),
    }),
  });

let remove = install();
let asset = '';
proxy.register('control', {
  fail: () => restore.reject(new Error('Locked')),
  lock: () => remove(),
  unlock: () => {
    remove = install();
  },
});
proxy.register('recordingstore', {
  write: async ({ id }, context) => ({
    size: (await read(context, id)).length,
  }),
});
proxy.register('studiostore', {
  begin: () => ({ upload: 'asset' }),
  append: async ({ id }, context) => {
    asset = await read(context, id);
  },
  finish: () => ({}),
  assets: () => ({ items: [{ checksum: asset }], cursor: null }),
});
