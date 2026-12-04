import { deny, IDENTITY_DIRECTORY } from './identity-storage.js';

const isMissing = (error) =>
  error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError';

const hasWritable = () =>
  typeof globalThis.FileSystemFileHandle?.prototype?.createWritable ===
  'function';

const walk = async (root, base, segments, isCreating) => {
  let directory = await root.getDirectoryHandle(base, {
    create: isCreating,
  });
  for (const name of segments) {
    directory = await directory.getDirectoryHandle(name, {
      create: isCreating,
    });
  }
  return directory;
};

const locate = (path) => {
  const segments = path.split('/');
  const file = segments.pop();
  return { segments, file };
};

const createOpfsStore = (
  storage = globalThis.navigator?.storage,
  base = IDENTITY_DIRECTORY,
) => {
  if (typeof storage?.getDirectory !== 'function') {
    deny('identity/unavailable', 'opfs');
  }
  if (!hasWritable()) deny('identity/unavailable', 'writable');

  const directoryOf = async (segments, isCreating) => {
    try {
      const root = await storage.getDirectory();
      return await walk(root, base, segments, isCreating);
    } catch (error) {
      if (isCreating || !isMissing(error)) throw error;
      return null;
    }
  };

  return {
    async read(path) {
      const { segments, file } = locate(path);
      const directory = await directoryOf(segments, false);
      if (directory === null) return null;
      try {
        const handle = await directory.getFileHandle(file);
        return new Uint8Array(await (await handle.getFile()).arrayBuffer());
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async write(path, bytes) {
      const { segments, file } = locate(path);
      const directory = await directoryOf(segments, true);
      const handle = await directory.getFileHandle(file, { create: true });
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
    },

    async remove(path) {
      const { segments, file } = locate(path);
      const directory = await directoryOf(segments, false);
      if (directory === null) return;
      try {
        await directory.removeEntry(file);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    },

    async list(path) {
      const segments = path ? path.split('/') : [];
      const directory = await directoryOf(segments, false);
      if (directory === null) return [];
      const names = [];
      for await (const name of directory.keys()) names.push(name);
      return names;
    },
  };
};

const createBrowserEnv = () => {
  const storage = globalThis.navigator?.storage;
  const canPersist = typeof storage?.persist === 'function';
  return {
    store: createOpfsStore(storage),
    locks: globalThis.navigator?.locks,
    persist: canPersist ? () => storage.persist() : undefined,
  };
};

export { createOpfsStore, createBrowserEnv };
