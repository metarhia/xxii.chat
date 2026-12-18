import type { Storage, EntryCopy, LogEntry } from 'globalstorage';
import type { ContactNodes } from './contact-nodes.js';
import type { ParsedEntry } from './chat-entry.js';

interface ChatDeliveryOptions {
  storage: Storage;
  userId: string;
  nodes: Pick<ContactNodes, 'call'>;
  copyOf(chat: string): EntryCopy;
  replica(): string;
  remote(chat: string): string;
  heldOf(chat: string): Promise<string>;
  verify(chat: string, entry: LogEntry): Promise<ParsedEntry | null>;
  keyOf(chat: string, commit: string): Promise<LogEntry | null>;
  pendingKey?(chat: string, commit: string): string;
  pending?(chat: string, opId: string): string;
  place?(chat: string, item: ParsedEntry): Promise<unknown>;
  dropScope(entity: string, scope: string): Promise<void>;
  changed(chat: string, opId: string): void;
  report(error: Error): void;
}

interface ChatDelivery {
  offer(item: { chat: string; opId: string }): Promise<boolean>;
  waitingKey(
    chat: string,
    commit: string,
    deviceId: string,
  ): Promise<string | null>;
  kick(chat: string, now?: boolean): void;
  waiting(chat: string, opId: string): Promise<boolean | null>;
  failure(chat: string, opId: string): Promise<string>;
  mark(chat: string, seq: number, op: string): Promise<void>;
  resume(): void;
  forget(chat: string): Promise<void>;
  reset(chat: string): Promise<void>;
  stop(chat: string): void;
  close(): void;
}

declare function createChatDelivery(options: ChatDeliveryOptions): ChatDelivery;

export { ChatDelivery, ChatDeliveryOptions, createChatDelivery };
