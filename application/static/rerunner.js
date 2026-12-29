const always = () => true;

// Runs one task at a time. A request during a run is carried out after it,
// also when that run failed; all callers share the outcome of the last run.
// Requests of one tick make one run, and an owner that closed gets none
const rerunner = (task, isOpen = always) => {
  let running = null;
  let again = false;
  let failure = null;
  const loop = async () => {
    await null;
    do {
      again = false;
      failure = null;
      try {
        if (isOpen()) await task();
      } catch (error) {
        failure = error;
      }
    } while (again);
    running = null;
    if (failure !== null) throw failure;
  };
  const run = () => {
    if (running === null) running = loop();
    else again = true;
    return running;
  };
  run.isIdle = () => running === null;
  run.flush = async () => {
    await running?.catch(() => {});
  };
  return run;
};

export { rerunner };
