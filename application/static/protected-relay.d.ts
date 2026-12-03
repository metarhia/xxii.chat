interface PushReply {
  ops: Array<{ status: string; seq?: number; code?: string }>;
  envelopes: Array<{ status: string; seq?: number; code?: string }>;
  head: number;
  envelopeHead: number;
}

interface PullReply {
  records: Array<{ seq: number; text: string }>;
  envelopes: Array<{ seq: number; text: string }>;
  head: number;
  horizon?: number;
  envelopeHead: number;
  acks: Array<{ deviceId: string; position: number }>;
}

interface HistoryPage {
  head: string;
  total: number;
  events: string[];
  genesis?: string;
}

interface ConversationItem {
  conversation: string;
  request: string;
  accept: string | null;
}

interface ProtectedTransport {
  available(): boolean;
  endpoint?(): string;
  onMembership?(handler: (data: unknown) => void): () => boolean;
  history?(args: {
    after?: number;
    limit?: number;
    user?: string;
  }): Promise<HistoryPage>;
  onConversation?(handler: (data: unknown) => void): () => boolean;
  request?(args: {
    text: string;
    proof: { genesis: string; events: string[] };
  }): Promise<{ status: string }>;
  accept?(args: {
    text: string;
    proof: { genesis: string; events: string[] };
  }): Promise<{ status: string }>;
  drop?(args: { conversation: string }): Promise<{ status: string }>;
  conversations?(args: { after?: number }): Promise<{
    items: ConversationItem[];
    total: number;
  }>;
  announce?(args: { events: string[] }): Promise<{
    head: string;
    learned: number;
    conflict: boolean;
  }>;
  watch?(): Promise<{ head: string }>;
  onHead(handler: (data: { scope: string }) => void): () => boolean;
  push(args: {
    scope: string;
    ops?: string[];
    envelopes?: string[];
  }): Promise<PushReply>;
  pull(args: {
    scope: string;
    after?: number;
    limit?: number;
    envelopesAfter?: number;
    ack?: number;
  }): Promise<PullReply>;
  prune?(args: {
    scope: string;
  }): Promise<{ horizon: number; bytes: number }>;
  subscribe(args: {
    scope: string;
  }): Promise<{ head: number; envelopeHead: number; source: string }>;
}

declare function createProtectedRelay(
  connection: () => {
    active: boolean;
    load(unit: string): Promise<unknown>;
  } | null,
): ProtectedTransport & { storageEnabled(): Promise<boolean> };

export {
  HistoryPage,
  ConversationItem,
  PushReply,
  PullReply,
  ProtectedTransport,
  createProtectedRelay,
};
