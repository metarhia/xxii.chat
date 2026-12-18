import type { PersonalBinding } from './personal-sync.js';
import type { Item, PersonalOp } from './personal-merge.js';
interface PersonalEvents {
  on(name: string, listener: (data: any) => void): () => void;
}

interface PersonalBackend {
  query(args: {
    entity: string;
    target?: string;
    targets?: string[];
    limit?: number;
    after?: string;
    expected?: PersonalBinding;
  }): Promise<{ items: Item[]; next?: string | null }>;
  mutate(
    args: (PersonalOp | { batch: PersonalOp[] }) & {
      expected?: PersonalBinding;
    },
  ): Promise<unknown>;
  state(): Promise<
    { state: string; stream?: string; seq?: number } & Partial<PersonalBinding>
  >;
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
  /** Loads the next page of a paged collection; false when it was the last. */
  more(id: string): Promise<boolean>;
  hasMore(id: string): boolean;
  /** The stored value; `undefined` while it is asked of the worker. */
  lookup(id: string, key: string): any;
  find(id: string, key: string): Promise<any>;
  act(
    id: string,
    action: any,
  ): Promise<{ mode: 'replica' | 'local'; ops: PersonalOp[] }>;
  actLocal(id: string, action: any): { mode: 'local'; ops: PersonalOp[] };
  reset(
    selection: string | string[],
    kind: 'local' | 'synced',
  ): Promise<{ ops: PersonalOp[] }>;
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
