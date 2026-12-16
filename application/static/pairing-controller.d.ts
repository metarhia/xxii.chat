import type { LinkView } from './pairing-service.js';
import type {
  MergeAddresses,
  MergeCounts,
  MergeStatus,
} from './enrollment-merge.js';

interface LinkUnit {
  state(): Promise<LinkView>;
  mergePreview?(args?: {
    addresses?: MergeAddresses;
  }): Promise<MergeCounts | null>;
  mergeStatus?(): Promise<MergeStatus>;
  on(name: 'state', handler: (view: LinkView) => void): void;
  on(name: 'merge', handler: () => void): void;
  [method: string]: unknown;
}

interface PairingController {
  open(mode: 'link' | 'join', text?: string): Promise<void>;
}

declare function createPairingController(options: {
  api: LinkUnit;
  copy: (text: string, notice: string) => unknown;
  addresses?: () => MergeAddresses | undefined;
  panel: HTMLElementTagNameMap['xxii-pairing'];
  reveal(): void;
}): PairingController;

export { LinkUnit, PairingController, createPairingController };
