interface Chapter {
  at: number;
  title: string;
}

interface Cue {
  start: number;
  end: number;
  text: string;
}

/**
 * What a file is shown with, a blob of its own next to the manifest:
 * times in milliseconds, `poster` an image of at most 24 KiB in b64u or
 * `''`. At most 128 KiB as canonical text.
 */
interface FileDetails {
  name: string;
  mime: string;
  duration: number;
  description: string;
  poster: string;
  chapters: Chapter[];
  cues: Cue[];
}

declare const MAX_DETAILS: number;

declare function createDetails(
  value: Partial<FileDetails> & { name: string; mime: string },
): FileDetails;
/** Clear without a key, sealed with the file key otherwise. */
declare function sealDetails(options: {
  fileKey?: Uint8Array | null;
  details: FileDetails;
}): Promise<{ text: string; id: string }>;
declare function openDetails(options: {
  fileKey?: Uint8Array | null;
  text: string;
  id?: string;
}): Promise<FileDetails>;

export { Chapter, Cue, FileDetails, MAX_DETAILS };
export { createDetails, sealDetails, openDetails };
