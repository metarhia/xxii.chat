import { Permissions } from './globalstorage.js';

const binaryReadRule = ({ id, resource, scope, entity, data }) => ({
  operations: ['read'],
  ids: [resource ?? id],
  scopes: [scope],
  entities: [entity],
  namespaces: [data.binary.namespace],
});

const readOptions = (record, signal) => ({
  record: record.id,
  expectedRevision: record.revision,
  permissions: new Permissions([binaryReadRule(record)], signal),
});

const withFile = async (binary, options, use) => {
  const file = await binary.open(options);
  if (!file) return null;
  try {
    return await use(file);
  } finally {
    await file.close();
  }
};

const readFile = async function* (binary, options, range) {
  const file = await binary.open(options);
  if (!file) throw new Error('Binary transfer is unavailable');
  try {
    yield* file.read(range);
  } finally {
    await file.close();
  }
};

export { binaryReadRule, readOptions, withFile, readFile };
