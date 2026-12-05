type StorageMode = 'on-demand' | 'selected' | 'full';
type InteractiveProfile = 'full' | 'lightweight' | 'local';
type FileKind = 'file' | 'image' | 'video' | 'audio' | 'recording';

interface FileSettings {
  v: number;
  profile: InteractiveProfile;
  mode: StorageMode;
  selected: { kinds: FileKind[]; fileIds: string[] };
  limits: { total: number; kinds: Record<FileKind, number> };
  transfers: { window: number; perSource: number; uploads: number };
  publish: { recordings: boolean; media: boolean };
  retention: { minRetention: number; maxOffline: number; grace: number };
}

interface FileItem {
  fileId: string;
  manifestId: string;
  kind: string;
  length: number;
  at: number;
  state: string;
  complete: boolean;
}

type SettingsPatch = {
  [K in keyof FileSettings]?: FileSettings[K] extends object
    ? Partial<FileSettings[K]>
    : FileSettings[K];
};

declare const VERSION: number;
declare const PROFILES: InteractiveProfile[];
declare const MODES: StorageMode[];
declare const KINDS: FileKind[];
declare const MAX_SELECTED: number;
declare const DEFAULTS: FileSettings;

declare function normalizeSettings(
  patch?: SettingsPatch | Record<string, unknown>,
  base?: FileSettings,
): FileSettings;
declare function isWanted(
  item: { fileId: string; kind: string },
  settings: FileSettings,
): boolean;
declare function planWanted(
  items: FileItem[],
  settings: FileSettings,
): string[];

export {
  StorageMode,
  InteractiveProfile,
  FileKind,
  FileSettings,
  FileItem,
  SettingsPatch,
  VERSION,
  PROFILES,
  MODES,
  KINDS,
  MAX_SELECTED,
  DEFAULTS,
  normalizeSettings,
  isWanted,
  planWanted,
};
