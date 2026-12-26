'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('activity lists running work and drops it when finished', async () => {
  const { beginActivity, watchActivity } =
    await import('../application/static/activity.js');
  const seen = [];
  const stop = watchActivity((items) => {
    seen.push(items);
  });
  const upload = beginActivity({
    title: 'clip.mp4',
    detail: 'Uploading',
    progress: 0,
  });
  upload.update({ progress: 0.5 });
  const save = beginActivity({
    title: 'Recording',
    detail: 'Saving',
    progress: null,
  });
  upload.finish();
  upload.finish();
  save.finish();
  let calls = 0;
  const { cancelActivity } = await import('../application/static/activity.js');
  const notes = beginActivity({
    title: 'notes.txt',
    detail: 'Uploading',
    progress: 0,
    cancel: () => {
      calls += 1;
    },
  });
  const current = seen.at(-1);
  cancelActivity(current[0].id);
  cancelActivity('missing');
  notes.finish();
  stop();
  assert.equal(calls, 1);
  assert.equal(current[0].canCancel, true);
  assert.deepEqual(
    seen.map((items) => items.map((item) => item.title).join(',')),
    [
      '',
      'clip.mp4',
      'clip.mp4',
      'clip.mp4,Recording',
      'Recording',
      '',
      'notes.txt',
      '',
    ],
  );
});

test('progress is reported once for each whole percent', async () => {
  const { eachPercent } = await import('../application/static/activity.js');
  const shown = [];
  const report = eachPercent((ratio) => shown.push(ratio));
  for (const ratio of [0, 0.004, 0.011, 0.019, 0.02, 1, 1]) report(ratio);
  assert.deepEqual(shown, [0, 0.011, 0.02, 1]);
});
