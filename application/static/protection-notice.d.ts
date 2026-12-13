import type { ProtectionSummary } from './protection-board.js';
import type { ProtectionBoard } from './protection-board.js';

interface ProtectionNotice extends HTMLElement {
  set board(board: ProtectionBoard | null);
  paint(summary: ProtectionSummary | null): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-protection': ProtectionNotice;
  }
}

export {};
