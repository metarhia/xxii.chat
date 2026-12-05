import type { PersonalBinding } from './personal-service.js';
import type { Item, PersonalOp } from './personal-merge.js';
interface PersonalEvents {
  on(name: string, listener: (data: any) => void): () => void;
}

interface PersonalBackend {
  query(args: {
    entity: string;
    limit?: number;
    after?: string;
    expected?: PersonalBinding;
  }): Promise<{ items: Item[]; next?: string | null }>;
  mutate(
    args: (PersonalOp | { batch: PersonalOp[] }) & {
      expected?: PersonalBinding;
    },
  ): Promise<unknown>;
  state(): Promise<{ state: string } & Partial<PersonalBinding>>;
}

interface LocalBackend {
  items(entity: string): Item[];
  act(id: string, action: any, ops: PersonalOp[]): void;
}

interface PersonalStateOptions {
  api?: PersonalBackend | null;
  events?: PersonalEvents | null;
  isEnabled?: () => boolean;
  local: LocalBackend;
  device: string | (() => string);
  now?: () => number;
  report?: (error: Error) => void;
}

interface PersonalState {
  mode(): 'replica' | 'local';
  start(): Promise<void>;
  read(id: string): any;
  refresh(id: string): Promise<boolean>;
  subscribe(id: string, listener: (view: any, id: string) => void): () => void;
  listenerCount(): number;
  act(
    id: string,
    action: any,
  ): Promise<{ mode: 'replica' | 'local'; ops: PersonalOp[] }>;
  actLocal(id: string, action: any): { mode: 'local'; ops: PersonalOp[] };
  reset(id: string, kind: 'local' | 'synced'): Promise<{ ops: PersonalOp[] }>;
  dispose(): void;
}

declare function createPersonalState(
  options: PersonalStateOptions,
): PersonalState;

export {
  PersonalEvents,
  PersonalBackend,
  LocalBackend,
  PersonalStateOptions,
  PersonalState,
  createPersonalState,
};
