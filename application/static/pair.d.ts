declare function isStrongId(value: unknown): value is string;
declare function pairOf(a: string, b: string): string;
declare function halvesOf(value: unknown): [string, string] | null;
declare function isPair(value: unknown): value is string;
declare function includes(pair: unknown, id: string): boolean;
declare function otherOf(pair: unknown, id: string): string;
declare function pairFor(a: string, b: string): string;

export { isStrongId, pairOf, halvesOf, isPair, includes, otherOf, pairFor };
