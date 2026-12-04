import type {
  HeadRelation,
  Conflict,
  MembershipStore,
} from './membership-store.js';

interface HistoryReply {
  head: string;
  total: number;
  events: string[];
}

interface HistoryRemote {
  history(args: { after?: number; limit?: number }): Promise<HistoryReply>;
  announce?(args: { events: string[] }): Promise<unknown>;
}

interface Exchange {
  learned: number;
  relation: HeadRelation;
  conflict: Conflict | null;
  head: string;
  known: HeadRelation;
}

interface MembershipSync {
  serve(args?: { after?: number; limit?: number }): Promise<HistoryReply>;
  exchange(remote: HistoryRemote, push?: boolean): Promise<Exchange>;
  learn(events: string[]): Promise<{ learned: number; results: string[] }>;
}

declare const PAGE: number;
declare const MAX_PAGES: number;
declare function codeOf(error: unknown): string;
declare function serveHistory(
  store: MembershipStore,
  args?: { after?: number; limit?: number },
): Promise<HistoryReply>;
declare function exchange(options: {
  store: MembershipStore;
  remote: HistoryRemote;
  onLearned?: (info: {
    learned: number;
    conflict: Conflict | null;
  }) => Promise<unknown> | unknown;
  push?: boolean;
}): Promise<Exchange>;
declare function createMembershipSync(options: {
  members: () => Promise<MembershipStore>;
  onLearned?: (info: { learned: number }) => Promise<unknown> | unknown;
}): MembershipSync;

export {
  HistoryReply,
  HistoryRemote,
  Exchange,
  MembershipSync,
  PAGE,
  MAX_PAGES,
  codeOf,
  serveHistory,
  exchange,
  createMembershipSync,
};
