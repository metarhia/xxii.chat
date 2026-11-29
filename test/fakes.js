'use strict';

const flush = () => new Promise((resolve) => setImmediate(resolve));

const createStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, `${value}`),
  };
};

module.exports = { flush, createStorage };
