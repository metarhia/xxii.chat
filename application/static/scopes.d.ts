/** Scopes without a roster; `chat:` lists are read by `chatOf`. */
type ParsedScope =
  | { text: string; class: 'personal'; userId: string }
  | { text: string; class: 'direct'; conversation: string };

declare function personalScope(userId: string): string;
declare function directScope(conversation: string): string;
/** Tells the class only; `parseScope` checks the rest of the text. */
declare function isDirectScope(scope: string): boolean;
/** The conversation of a scope that `isDirectScope` accepted. */
declare function pairOfScope(scope: string): string;
declare function parseScope(text: unknown): ParsedScope;
declare function isScope(text: unknown): boolean;

export {
  ParsedScope,
  personalScope,
  directScope,
  isDirectScope,
  pairOfScope,
  parseScope,
  isScope,
};
