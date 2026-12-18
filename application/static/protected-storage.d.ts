type StateName = 'conversations';

interface StateFiles {
  read(name: StateName): Promise<Record<string, any> | null>;
  write(name: StateName, value: Record<string, unknown>): Promise<void>;
}

declare function createWriter(task: () => Promise<void>): () => Promise<void>;
declare function createScopeState(
  storage: import('globalstorage').Storage,
  userId: string,
  area: string,
): StateFiles;

export { StateName, StateFiles, createWriter, createScopeState };
