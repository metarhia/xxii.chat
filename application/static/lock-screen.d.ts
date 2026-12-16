import type { SessionClient } from './session-client.js';

export function showLockScreen(
  doc: Document,
  client: SessionClient,
): Promise<void>;
export function openSession(
  doc: Document,
  client: SessionClient,
): Promise<void>;
