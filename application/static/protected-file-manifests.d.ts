interface BlobStore {
  open(): Promise<void>;
  flush(): Promise<void>;
  has(id: string): boolean;
  read(id: string, flags?: { verify?: boolean }): Promise<Uint8Array | null>;
  put(
    id: string,
    bytes: Uint8Array,
    flags?: { verify?: boolean },
  ): Promise<string>;
  remove(id: string): Promise<boolean>;
  ids(): string[];
  stored(): Map<string, { at: number }>;
  count(): number;
}

export { BlobStore };
