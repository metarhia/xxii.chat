import type { PersonalState } from './personal-state.js';
import type { Item, PersonalOp } from './personal-merge.js';

interface HubBackend {
  keys: string[];
  items(entity: string): Item[];
  act(id: string, action: any, ops: PersonalOp[]): void;
}

interface HubUnit {
  state(): Promise<{
    state: string;
    deviceId?: string;
    scope?: string;
    keys?: { keys: number; epoch: number | null };
  }>;
  query(args: any): Promise<any>;
  mutate(args: any): Promise<any>;
  on(name: string, listener: (data: any) => void): void;
  off(name: string, listener: (data: any) => void): void;
}

interface HubOptions {
  report?: (error: Error) => void;
  onFail?: (error: Error) => void;
  now?: () => number;
}

interface PersonalHub {
  register(id: string, backend: HubBackend): () => void;
  bind(
    unit: HubUnit,
    win?: {
      addEventListener(name: string, listener: (event: any) => void): void;
      removeEventListener(name: string, listener: (event: any) => void): void;
    } | null,
  ): Promise<void>;
  dispose(): void;
  personal: PersonalState;
  read(id: string): any;
  act: PersonalState['act'];
  write(id: string, action: any): boolean;
  enabled(id?: string): boolean;
  subscribe: PersonalState['subscribe'];
  refresh(id: string): Promise<boolean>;
  mode(id?: string): 'replica' | 'local';
  scope(): string;
  device(): string;
}

declare function createPersonalHub(options?: HubOptions): PersonalHub;

export { HubBackend, HubUnit, HubOptions, PersonalHub, createPersonalHub };
