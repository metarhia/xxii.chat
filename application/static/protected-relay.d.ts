interface ConversationItem {
  conversation: string;
  request: string;
  accept: string | null;
  created?: number;
  local?: string;
  policy?: string;
  revision?: number;
  previous?: ConversationItem;
}

interface ProtectedTransport {
  available(): boolean;
  onConversation?(handler: (data: unknown) => void): () => boolean;
  request?(args: { text: string }): Promise<{ status: string }>;
  accept?(args: { text: string }): Promise<{ status: string }>;
  admit?(args: {
    request: string;
    accept: string;
  }): Promise<{ status: string }>;
  drop?(args: {
    conversation: string;
    request?: string;
  }): Promise<{ status: string }>;
  conversations?(args: { after?: number }): Promise<{
    items: ConversationItem[];
    total: number;
  }>;
}

declare function createProtectedRelay(
  connection: () => {
    active: boolean;
    load(unit: string): Promise<unknown>;
  } | null,
): ProtectedTransport & { close(): void };

export { ConversationItem, ProtectedTransport, createProtectedRelay };
