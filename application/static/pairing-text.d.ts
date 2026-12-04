import type { MergeCounts } from './enrollment-merge.js';

interface ImpactView {
  userRows?: string[];
  policy?: string;
  terms?: { perms: string[]; history: 'full' | 'none' } | null;
  merge?: MergeCounts;
}

declare const STAGING_TEXT: string;
declare function errorText(code: string): string;
declare function statusText(status: string): string;
declare function countdown(until: number, now?: number): string;
declare function mergeSummary(counts?: MergeCounts | null): string;
declare function policyLines(
  policy: string | undefined,
  counts?: MergeCounts,
): string[];
declare function termsLine(terms: ImpactView['terms']): string;
declare function impactLines(view: ImpactView): string[];

export { ImpactView, STAGING_TEXT };
export { errorText, statusText, countdown };
export { policyLines, termsLine, impactLines, mergeSummary };
