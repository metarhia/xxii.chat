const READ_BYTES = 4 * 1024 * 1024;

const audioReader = (file, window = READ_BYTES) => {
  let start = 0;
  let block = new Uint8Array();
  const fill = async (at, size) => {
    const end = Math.min(file.size, at + Math.max(size, window));
    block = new Uint8Array(await file.slice(at, end).arrayBuffer());
    start = at;
    if (block.length < size) throw new Error('Incomplete audio data.');
    return block.subarray(0, size);
  };
  return (at, size) => {
    if (
      !Number.isSafeInteger(at) ||
      at < 0 ||
      size < 0 ||
      at + size > file.size
    ) {
      throw new Error('Invalid audio data offset.');
    }
    const offset = at - start;
    return offset >= 0 && offset + size <= block.length
      ? block.subarray(offset, offset + size)
      : fill(at, size);
  };
};

export { audioReader };
