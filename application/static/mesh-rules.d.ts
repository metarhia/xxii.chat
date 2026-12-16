declare const PIN_LIMIT: number;
declare const SYNC_TEXT_MAX: number;

declare function pin(
  pins: Map<string, string>,
  peer: string,
  principal: { userId: string },
): void;
declare function tagOf(text: unknown): string | null;
declare function authorizeSync(input: {
  text: string;
  local: { userId: string } | null;
  principal: { userId: string; perms?: string[] } | null;
}): boolean;
export { PIN_LIMIT, pin, SYNC_TEXT_MAX, tagOf, authorizeSync };
