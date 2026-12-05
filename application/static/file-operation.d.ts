import type { DomainCheck, Mutation } from './scope-store.js';

interface FileRef {
  fileId: string;
  rev: number;
  manifest: string;
}

declare const FILE_TYPE: string;
declare const ENTITY: string;

declare function isBlobId(value: unknown): value is string;
declare function fileMutation(ref: FileRef): Mutation;
declare function refOf(value: unknown): FileRef | null;
declare const checkFileDelta: DomainCheck;

export {
  FileRef,
  FILE_TYPE,
  ENTITY,
  isBlobId,
  fileMutation,
  refOf,
  checkFileDelta,
};
