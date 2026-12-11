import type { OperationHeader } from './protected-operation.js';

declare function kindOf(delta: {
  entity: string;
  data: Record<string, unknown>;
}): string;
declare function describeDelta(input: {
  plaintext: Uint8Array;
  header: OperationHeader;
}): {
  kind: string;
  targets: string[];
  summary?: string;
  time?: number | null;
};
declare function rewriteDelta(
  stamp: () => { time: number; replica: string },
): (input: {
  plaintext: Uint8Array;
  header: OperationHeader;
  opId: string;
}) => Uint8Array;

export { kindOf, describeDelta, rewriteDelta };
