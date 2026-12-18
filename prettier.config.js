'use strict';

module.exports = {
  printWidth: 80,
  singleQuote: true,
  trailingComma: 'all',
  tabWidth: 2,
  useTabs: false,
  semi: true,
  overrides: [
    {
      files: 'test/fixtures/multi-device/list-entry.json',
      options: { printWidth: 8 },
    },
  ],
};
