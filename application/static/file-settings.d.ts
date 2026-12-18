type StorageMode = 'on-demand' | 'selected' | 'full';
type InteractiveProfile = 'full' | 'lightweight' | 'local';
type FileKind = 'file' | 'image' | 'video' | 'audio' | 'recording';

/**
 * `mode`: which files of newly loaded entries this device fetches by
 * itself. `limits.total`: bytes of the cache, 0 for a quarter of the
 * storage quota.
 */
interface FileSettings {
  v: number;
  profile: InteractiveProfile;
  mode: StorageMode;
  selected: { kinds: FileKind[] };
  limits: { total: number };
  transfers: { window: number };
  publish: { recordings: boolean; media: boolean };
}

type SettingsPatch = {
  [K in keyof FileSettings]?: FileSettings[K] extends object
    ? Partial<FileSettings[K]>
    : FileSettings[K];
};

declare const DEFAULTS: FileSettings;

declare function normalizeSettings(
  patch?: SettingsPatch | Record<string, unknown>,
  base?: FileSettings,
): FileSettings;
declare function kindOf(mime: string): FileKind;
declare function isWanted(
  file: { mime: string },
  settings: FileSettings,
): boolean;

export {
  StorageMode,
  InteractiveProfile,
  FileKind,
  FileSettings,
  SettingsPatch,
  DEFAULTS,
  normalizeSettings,
  kindOf,
  isWanted,
};
