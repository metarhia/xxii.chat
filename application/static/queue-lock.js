const queueLock = ({ limit = Infinity, busy } = {}) => {
  let tail = Promise.resolve();
  let pending = 0;
  const run = (task) => {
    if (pending >= limit) throw busy();
    pending++;
    const result = tail.then(task).finally(() => pending--);
    tail = result.catch(() => {});
    return result;
  };
  run.flush = () => tail;
  return run;
};

export { queueLock };
