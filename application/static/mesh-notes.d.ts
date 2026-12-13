type NoteState = 'linked' | 'failed' | 'connecting';

interface NoteHop {
  link: string;
  network: boolean;
  encryption: string;
  authenticated: string;
  name: string;
  loopback: boolean;
  route: string;
}

interface NoteEndpoint {
  state: string;
  code: string;
  sealing: string;
  binding: string;
  peer: { verified: boolean } | null;
}

interface NoteProtection {
  hops: NoteHop[];
  endpoint: NoteEndpoint;
}

interface MeshNote {
  device: string;
  state: NoteState;
  protection: NoteProtection | null;
  owner: string;
  until: number;
}

declare const MAX_NOTES: number;
declare const MAX_HOPS: number;
declare function readNote(value: unknown): MeshNote | null;
declare function readNotes(list: unknown): MeshNote[];

export {
  NoteState,
  NoteProtection,
  MeshNote,
  MAX_NOTES,
  MAX_HOPS,
  readNote,
  readNotes,
};
