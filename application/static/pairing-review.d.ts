import type { FlowView } from './pairing-view.js';

declare const SAS_DIGITS: number;

declare function buildWait(view: FlowView): HTMLElement;
declare function buildReview(view: FlowView): HTMLElement;
declare function buildDone(view: FlowView): HTMLElement;
declare function screenOf(view: FlowView): 'wait' | 'review' | 'done';
declare function keyOf(view: FlowView): string;

export { SAS_DIGITS, buildWait, buildReview, buildDone, screenOf, keyOf };
