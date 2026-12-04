import type { DomainCheck, PersonalDelta } from './scope-store.js';
import type { OutboxView } from './outbox.js';

type DeliveryState =
  | 'pending'
  | 'relayed'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'refused';

declare const ENTITY: string;
declare const PREFIX: string;
declare const CHAIN: string;
declare const TYPE: string;

declare function targetOf(opId: string): string;
declare function chainTarget(deviceId: string): string;
declare function chainOf(target: string): string | null;
declare function marksOf(
  record: Record<string, unknown> | null | undefined,
  devices: Set<string>,
): { delivered: number; read: number };
declare function opOf(target: string): string | null;
declare function deliveredName(userId: string): string;
declare function readName(userId: string): string;
declare function fieldsOf(
  userId: string,
  isRead: boolean,
): Record<string, true>;
declare function checkReceipt(input: {
  delta: PersonalDelta;
  header: { userId: string; deviceId: string };
}): true | string;
declare function validatorOf(check: DomainCheck): DomainCheck;
declare function stateOf(input: {
  entry: OutboxView | null;
  delivered: boolean;
  read: boolean;
}): DeliveryState;

export {
  DeliveryState,
  ENTITY,
  PREFIX,
  CHAIN,
  TYPE,
  targetOf,
  chainTarget,
  chainOf,
  marksOf,
  opOf,
  deliveredName,
  readName,
  fieldsOf,
  checkReceipt,
  validatorOf,
  stateOf,
};
