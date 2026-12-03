import { serveBinaryWriter } from './globalstorage.js';

const receive = ({ data, ports }) => {
  if (data !== 'xxii:opfs-writer' || ports.length !== 1) return;
  self.removeEventListener('message', receive);
  const ready = (available) =>
    self.postMessage(available === false ? 'unavailable' : 'ready');
  serveBinaryWriter(ports[0], ready).finally(() => {
    self.postMessage('closed');
    self.close();
  });
};

self.addEventListener('message', receive);
