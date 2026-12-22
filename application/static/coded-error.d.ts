import { Params } from './locale.js';

type CodedError = Error & { code: string; params?: Params };

declare function codedError(
  code: string,
  message: string,
  params?: Params,
): CodedError;
declare function textError(key: string, params?: Params): CodedError;
declare function shownError(error: unknown): string;

export { CodedError };
export { codedError, textError, shownError };
