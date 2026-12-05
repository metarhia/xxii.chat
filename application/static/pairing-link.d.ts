type TextInspection =
  | { kind: 'empty' }
  | { kind: 'code'; code: string }
  | { kind: 'invalid'; code: string }
  | { kind: 'invite'; origin: string; isHere: boolean; expires: number };

declare const PAIR_KEY: string;

declare function takePairFragment(
  where?: Pick<Location, 'hash' | 'pathname' | 'search'>,
  past?: Pick<History, 'replaceState' | 'state'>,
): string;
declare function inspectText(
  input: string,
  origin: string,
  now?: number,
): TextInspection;

export { TextInspection, PAIR_KEY, takePairFragment, inspectText };
