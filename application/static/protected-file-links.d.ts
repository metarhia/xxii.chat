import type { BlobPeer } from './file-sources.js';

interface FileMesh {
  peer: BlobPeer;
  devices(): string[];
}

export { FileMesh };
