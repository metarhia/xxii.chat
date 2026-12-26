import { Params } from './locale.js';

type CodedError = Error & { code: string; params?: Params };

declare function codedError(
  code: string,
  message: string,
  params?: Params,
): CodedError;
declare function textError(key: string, params?: Params): CodedError;
declare function shownError(error: unknown): string;
/** An error from a file worker, with the text of the key if it has no code. */
declare function workerError(
  reply: { code?: unknown; error: string },
  key: string,
): CodedError;
/**
 * Worker methods that return, not throw, a refusal: an error whose code is
 * `family/reason` or a catalogue key.
 */
declare function answered<T extends object>(methods: T): T;

export { CodedError };
export { codedError, textError, shownError, workerError, answered };
