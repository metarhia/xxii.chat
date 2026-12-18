import type { LinkView } from './pairing-service.js';
import type { MergeStatus } from './enrollment-merge.js';

interface PairingDialog extends HTMLElement {
  readonly isOpen: boolean;
  readonly mode: 'link' | 'join';
  open(mode: 'link' | 'join', text?: string): void;
  close(): void;
  paint(): void;
  set view(view: LinkView);
  set message(text: string);
  set mergeStatus(status: MergeStatus);
}

interface PairingEvents {
  'xxii-pairing-invite': CustomEvent<undefined>;
  'xxii-pairing-invite-mesh': CustomEvent<{
    method: 'code';
    transport: 'mesh';
    device: string;
  }>;
  'xxii-pairing-join': CustomEvent<{ text: string }>;
  'xxii-pairing-accept': CustomEvent<Record<string, never>>;
  'xxii-pairing-approve': CustomEvent<{
    rev: number;
    sas?: string;
    fingerprint?: string;
  }>;
  'xxii-pairing-terms': CustomEvent<{ kind: 'full' | 'storage' }>;
  'xxii-pairing-copy-link': CustomEvent<{ text: string }>;
  'xxii-pairing-copy-code': CustomEvent<{ text: string }>;
  'xxii-pairing-copy-print': CustomEvent<{ text: string }>;
  'xxii-pairing-close': CustomEvent<undefined>;
  'xxii-pairing-toggle': CustomEvent<{ open: boolean; mode: 'link' | 'join' }>;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-pairing': PairingDialog;
  }

  interface HTMLElementEventMap extends PairingEvents {}
}

export {};
