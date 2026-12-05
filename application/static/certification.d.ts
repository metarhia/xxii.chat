import type { CheckpointIndex, Entry, ProofEntry } from './checkpoint.js';
import type { MembershipStore } from './membership-store.js';
import type { OperationHeader } from './protected-operation.js';

interface Certification {
  index: CheckpointIndex;
  refresh(): Promise<boolean>;
  addSets(sets: Map<string, Entry[]>): Promise<number>;
  certified(header: OperationHeader, digest: string): Promise<boolean>;
  addProof(entry: ProofEntry): boolean;
}

declare function createCertification(options: {
  members: () => Promise<MembershipStore>;
}): Certification;

export { Certification, createCertification };
