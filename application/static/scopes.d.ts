type ParsedScope =
  | { text: string; class: 'personal'; userId: string }
  | { text: string; class: 'files'; userId: string }
  | { text: string; class: 'direct'; conversation: string };

declare const MAX_SCOPE_LENGTH: number;

declare function personalScope(userId: string): string;
declare function filesScope(userId: string): string;
declare function directScope(conversation: string): string;
declare function parseScope(text: unknown): ParsedScope;
declare function isScope(text: unknown): boolean;
declare function participantsOf(scope: ParsedScope): string[];
declare function involves(scope: ParsedScope, userId: string): boolean;

export {
  ParsedScope,
  MAX_SCOPE_LENGTH,
  personalScope,
  filesScope,
  directScope,
  parseScope,
  isScope,
  participantsOf,
  involves,
};
