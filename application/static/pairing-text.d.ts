import type { MergeCounts } from './enrollment-merge.js';

interface ImpactView {
  userRows?: string[];
  policy?: string;
  terms?: { perms: string[]; history: 'full' | 'none' } | null;
  merge?: MergeCounts;
}

declare function errorText(code: string): string;
declare function statusText(status: string): string;
declare function countdown(until: number, now?: number): string;
declare function impactLines(view: ImpactView): string[];

export { ImpactView };
export { errorText, statusText, countdown };
export { impactLines };
