type TextValue = string | { [form: string]: string };
type Catalogue = { [key: string]: TextValue };
type Params = { [name: string]: string | number };

declare const LANGUAGES: string[];
declare const FORMAT_FALLBACK: { [tag: string]: string };
declare const PLACEHOLDER: RegExp;

declare function matchLanguage(tag: string): string;
declare function bestLanguage(tags: readonly string[]): string;
declare function chosenLanguage(
  stored: string,
  tags: readonly string[],
): string;
declare function directionOf(tag?: string): 'ltr' | 'rtl';
declare function formatTag(): string;
declare function t(key: string, params?: Params): string;
declare function raw(key: string, params?: Params): string;
declare function plain(key: string, params?: Params): string;
declare function bare(text: string): string;
declare function isolate(value: unknown): string;
declare function fill(template: string, params?: Params): string;
declare function pluralForm(count: number): Intl.LDMLPluralRule;
declare function setCatalogue(tag: string, texts: Catalogue): void;
declare function setLanguage(tag: string): string;
declare function loadLanguage(tag: string): Promise<string>;
declare function currentLanguage(): string;
declare function timeOf(timestamp: number): string;
declare function dateOf(timestamp: number): string;
declare function dayKey(timestamp: number): string;
declare function dayOf(timestamp: number): string;
declare function dayLabel(timestamp: number): string;
declare function shortDateOf(timestamp: number, withYear?: boolean): string;
declare function formatSize(bytes: number): string;
declare function formatNumber(value: number): string;
declare function formatDecimal(value: number, digits: number): string;
declare function compareText(left: string, right: string): number;
/** The items with the comma of the language between them. */
declare function formatList(items: string[]): string;

export { Catalogue, Params, TextValue };
export { LANGUAGES, FORMAT_FALLBACK, PLACEHOLDER };
export { matchLanguage, bestLanguage, chosenLanguage, directionOf };
export { formatTag };
export { t, raw, plain, bare, isolate, fill, pluralForm };
export { setCatalogue, setLanguage, loadLanguage, currentLanguage };
export { timeOf, dateOf, dayKey, dayOf, dayLabel, shortDateOf };
export { formatSize, formatNumber, formatDecimal };
export { compareText, formatList };
