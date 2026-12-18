/* This import should not be removed. We need to reference impress explicitly
 * so that tsc correctly resolved global variables.
 * For some odd reason using typeRoots results in an array of errors.
 * The problem should have been fixed by having an index file but no luck.
 * PR with the correct fix would be greatly appreciated. */
import * as _impress from 'impress';

declare global {
  namespace api {}

  namespace lib {}

  namespace domain {
    namespace guests {
      interface Access {
        userId: string;
        deviceId: string;
        peer: string;
        sessionId: string;
        signal: AbortSignal;
        record: import('../application/static/account-list.js').AccountState;
      }

      function access(
        client: object,
        method: string,
        chat: string,
        sessionId?: string,
      ): Access | null;
    }
  }

  namespace db {}
}

export interface ErrorOptions {
  code?: number | string;
  cause?: Error;
}

export class Error extends global.Error {
  constructor(message: string, options?: number | string | ErrorOptions);
  message: string;
  stack: string;
  code?: number | string;
  cause?: Error;
}

type Errors = Record<string, string>;

export class DomainError extends Error {
  constructor(code?: string, options?: number | string | ErrorOptions);
  message: string;
  stack: string;
  code?: number | string;
  cause?: Error;
  toError(errors: Errors): Error;
}
