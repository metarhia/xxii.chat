'use strict';

const init = require('eslint-config-metarhia');

const VENDOR = [
  'application/static/metacom.js',
  'application/static/metautil.js',
  'application/static/globalstorage.js',
  '.plan/**',
];

module.exports = [
  { ignores: VENDOR },
  ...init,
  {
    files: ['test/fixtures/upload-worker.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: { self: true },
    },
    rules: { strict: 'off' },
  },
  {
    files: ['application/**/*.js'],
    rules: {
      strict: 'off',
    },
    languageOptions: {
      sourceType: 'module',
      globals: {
        api: true,
        application: true,
        config: true,
        context: true,
        node: true,
        npm: true,
        lib: true,
        db: true,
        bus: true,
        domain: true,
        metarhia: true,
        DomainError: true,
        document: true,
        location: true,
        self: true,
        caches: true,
        navigator: true,
        File: true,
        localStorage: true,
        Notification: true,
        requestAnimationFrame: true,
        matchMedia: true,
        getComputedStyle: true,
        history: true,
        CSS: true,
        IntersectionObserver: true,
        BroadcastChannel: true,
        createImageBitmap: true,
        Worker: true,
        MediaStream: true,
        MediaStreamTrackProcessor: true,
        MediaStreamTrackGenerator: true,
        VideoTrackGenerator: true,
        OffscreenCanvas: true,
        VideoFrame: true,
      },
    },
  },
  {
    files: ['application/static/locale-*.js', 'application/static/*-texts.js'],
    rules: {
      'max-len': 'off',
    },
  },
];
