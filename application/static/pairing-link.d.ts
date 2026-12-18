type TextInspection =
  | { kind: 'empty' }
  | { kind: 'code'; code: string }
  | { kind: 'invalid'; code: string }
  | { kind: 'invite'; origin: string; isHere: boolean; expires: number };

declare function takePairFragment(
  where?: Pick<Location, 'hash' | 'pathname' | 'search'>,
  past?: Pick<History, 'replaceState' | 'state'>,
): string;
declare function inspectText(
  input: string,
  origin: string,
  now?: number,
): TextInspection;

export { TextInspection, takePairFragment, inspectText };
