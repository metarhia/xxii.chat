interface RecoveryNotice extends HTMLElement {
  /** `removed`: this device was removed; `recovery`: set up recovery. */
  paint(state: '' | 'recovery' | 'removed'): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-recovery-notice': RecoveryNotice;
  }

  interface HTMLElementEventMap {
    'xxii-recovery-setup': CustomEvent<undefined>;
    'xxii-recovery-later': CustomEvent<undefined>;
  }
}

export type { RecoveryNotice };
