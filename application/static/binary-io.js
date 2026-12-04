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

export { withFile, readFile };
