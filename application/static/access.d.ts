import type { AccessNotice } from './access-notice.js';
import type {
  AccessPage,
  AdmissionDecision,
  AdmissionItem,
  AdmissionPage,
  AdmissionView,
} from './settings-access.js';

interface AdmissionApi {
  state(): Promise<AdmissionView>;
  request(args: { note: string }): Promise<AdmissionView>;
  list(args: { after: number; state: string }): Promise<AdmissionPage>;
  accept(args: { userId: string; reason: string }): Promise<AdmissionItem>;
  refuse(args: { userId: string; reason: string }): Promise<AdmissionItem>;
  withdraw(args: { userId: string; reason: string }): Promise<AdmissionItem>;
  on(name: 'changed', listener: (data: object) => void): void;
  off(name: 'changed', listener: (data: object) => void): void;
}

declare class AccessView {
  constructor(options: {
    page: AccessPage;
    notice: AccessNotice;
    open(): void;
    notify(text: string, type: string): void;
    report(error: Error): void;
    account(): string | null;
    copy(userId: string): void;
  });
  /** The account is an administrator of the node, as last reported. */
  get isAdministrator(): boolean;
  /** The node answered and does not serve this account. */
  get isUnserved(): boolean;
  bind(api: AdmissionApi | null | undefined): void;
  reset(): void;
  refresh(): Promise<void>;
  request(note: string): Promise<void>;
  list(after: number): Promise<void>;
  decide(decision: AdmissionDecision): Promise<void>;
}

export { AdmissionApi, AccessView };
