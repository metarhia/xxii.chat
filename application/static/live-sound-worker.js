import { copyLive } from './live-sound.js';

const ended = () => void self.postMessage({ ended: true });

self.onmessage = ({ data }) => {
  copyLive(data).then(ended, ended);
};
