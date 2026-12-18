'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';

const load = () => import(`${STATIC}file-settings.js`);

test('settings are checked and merged field by field', async () => {
  const { DEFAULTS, normalizeSettings } = await load();
  assert.deepEqual(normalizeSettings(), DEFAULTS);
  assert.equal(DEFAULTS.mode, 'on-demand');
  assert.equal(DEFAULTS.transfers.window, 4);
  const next = normalizeSettings({
    mode: 'selected',
    selected: { kinds: ['image', 'image', 'video'] },
    limits: { total: 1000 },
    unknown: true,
  });
  assert.deepEqual(next.selected.kinds, ['image', 'video']);
  assert.equal(next.limits.total, 1000);
  assert.equal(next.profile, 'full');
  assert.equal('unknown' in next, false);
  const kept = normalizeSettings({ transfers: { window: 16 } }, next);
  assert.equal(kept.mode, 'selected');
  assert.equal(kept.transfers.window, 16);
});

test('wrong settings are refused with a code', async () => {
  const { normalizeSettings } = await load();
  const wrong = [
    [{ profile: 'heavy' }, 'files/profile'],
    [{ mode: 'everything' }, 'files/mode'],
    [{ selected: { kinds: ['pdf'] } }, 'files/selected'],
    [{ selected: { kinds: 'image' } }, 'files/selected'],
    [{ limits: { total: -1 } }, 'files/limits'],
    [{ limits: { total: 1.5 } }, 'files/limits'],
    [{ transfers: { window: 0 } }, 'files/transfers'],
    [{ transfers: { window: 17 } }, 'files/transfers'],
    [{ publish: { media: 'yes' } }, 'files/publish'],
  ];
  for (const [patch, code] of wrong) {
    assert.throws(() => normalizeSettings(patch), { code });
  }
});

test('the mode decides which files come by themselves', async () => {
  const { normalizeSettings, kindOf, isWanted } = await load();
  assert.equal(kindOf('image/png'), 'image');
  assert.equal(kindOf('video/mp4'), 'video');
  assert.equal(kindOf('audio/ogg'), 'audio');
  assert.equal(kindOf('application/pdf'), 'file');
  assert.equal(kindOf(''), 'file');
  const image = { mime: 'image/png' };
  const pdf = { mime: 'application/pdf' };
  const wanted = (patch, file) => isWanted(file, normalizeSettings(patch));
  assert.equal(wanted({}, image), false);
  assert.equal(wanted({ mode: 'full' }, pdf), true);
  const selected = { mode: 'selected', selected: { kinds: ['image'] } };
  assert.equal(wanted(selected, image), true);
  assert.equal(wanted(selected, pdf), false);
  const light = { mode: 'full', profile: 'lightweight' };
  assert.equal(wanted(light, image), false);
  assert.equal(wanted({ mode: 'full', profile: 'local' }, image), false);
});
