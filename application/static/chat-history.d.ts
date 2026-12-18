import type { Storage } from 'globalstorage';

interface HistoryStatus {
  complete: number;
  total: number;
  problem: '' | 'space' | 'rewritten';
}

interface ChatHistoryOptions {
  storage: Storage;
  userId: string;
  replica: string;
  load(
    chat: string,
    args: { before: number; limit: number },
  ): Promise<number | false | 'repeat'>;
  active(): boolean;
  busy(): boolean;
  notify(status: HistoryStatus): void;
  report(error: unknown): void;
}

interface ChatHistory {
  add(chat: string, seq: number, problem?: string): Promise<void>;
  status(): HistoryStatus;
  retry(): HistoryStatus;
  forget(chat: string): Promise<void>;
  close(): Promise<void>;
}

declare function createChatHistory(options: ChatHistoryOptions): ChatHistory;

export { HistoryStatus, ChatHistoryOptions, ChatHistory, createChatHistory };
