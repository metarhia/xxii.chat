let nextId = 0;
const tasks = [];
const listeners = new Set();

const snapshot = () =>
  tasks.map((task) => ({
    id: task.id,
    title: task.title,
    detail: task.detail,
    progress: task.progress,
    canCancel: task.canCancel,
  }));

const publish = () => {
  const items = snapshot();
  for (const listener of listeners) listener(items);
};

const beginActivity = ({
  title,
  detail = '',
  progress = null,
  cancel = null,
}) => {
  const task = {
    id: String(++nextId),
    title,
    detail,
    progress,
    cancel,
    canCancel: Boolean(cancel),
  };
  tasks.push(task);
  publish();
  const update = (patch) => {
    if (!tasks.includes(task)) return;
    if (patch.title !== undefined) task.title = patch.title;
    if (patch.detail !== undefined) task.detail = patch.detail;
    if (patch.progress !== undefined) task.progress = patch.progress;
    if (patch.canCancel !== undefined) task.canCancel = patch.canCancel;
    publish();
  };
  const finish = () => {
    const index = tasks.indexOf(task);
    if (index < 0) return;
    tasks.splice(index, 1);
    publish();
  };
  return { update, finish };
};

const eachPercent = (report) => {
  let shown = -1;
  return (ratio) => {
    const percent = Math.floor(ratio * 100);
    if (percent === shown) return;
    shown = percent;
    report(ratio);
  };
};

const cancelActivity = (id) => {
  const task = tasks.find((item) => item.id === id);
  if (!task?.canCancel) return;
  task.cancel();
};

const watchActivity = (listener) => {
  listeners.add(listener);
  listener(snapshot());
  return () => listeners.delete(listener);
};

export { beginActivity, eachPercent, cancelActivity, watchActivity };
