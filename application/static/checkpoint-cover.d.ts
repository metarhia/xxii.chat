import type { Entry } from './checkpoint.js';

declare function coverOf(options: {
  scope: string;
  entries: Entry[];
  applied: Array<{ eventId: string; record: Record<string, any> }>;
}): Promise<{ covered: boolean; epoch: number | null; count: number }>;

export { coverOf };
