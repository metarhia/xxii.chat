import type { LinkView } from './pairing-service.js';
import type { MergeCounts, MergeStatus } from './enrollment-merge.js';

interface PairingDialog extends HTMLElement {
  readonly isOpen: boolean;
  open(mode: 'link' | 'join', text?: string): void;
  close(): void;
  paint(): void;
  set view(view: LinkView);
  set message(text: string);
  set mergePreview(counts: MergeCounts | null);
  set mergeStatus(status: MergeStatus);
}

interface PairingEvents {
  'xxii-pairing-invite-qr': CustomEvent<{ method: 'qr' }>;
  'xxii-pairing-invite-link': CustomEvent<{ method: 'link' }>;
  'xxii-pairing-invite-code': CustomEvent<{ method: 'code' }>;
  'xxii-pairing-invite-mesh': CustomEvent<{
    method: 'code';
    transport: 'mesh';
    device: string;
  }>;
  'xxii-pairing-join': CustomEvent<{
    text: string;
    code: string;
    policy: 'merge' | 'replace';
  }>;
  'xxii-pairing-accept': CustomEvent<{ policy: 'merge' | 'replace' }>;
  'xxii-pairing-decline': CustomEvent<Record<string, never>>;
  'xxii-pairing-approve': CustomEvent<{ rev: number; sas: string }>;
  'xxii-pairing-cancel': CustomEvent<Record<string, never>>;
  'xxii-pairing-dismiss': CustomEvent<Record<string, never>>;
  'xxii-pairing-copy-link': CustomEvent<{ text: string }>;
  'xxii-pairing-copy-print': CustomEvent<{ text: string }>;
  'xxii-pairing-close': CustomEvent<undefined>;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-pairing': PairingDialog;
  }

  interface HTMLElementEventMap extends PairingEvents {}
}

export {};
