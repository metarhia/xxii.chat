interface CardRecord {
  id: string;
  nick: string;
  timestamp: number;
  call: string;
}

interface CallRecord extends CardRecord {
  chat: string;
  ended?: number;
  peak?: number;
  names: string[];
}

interface CardView {
  id: string;
  label: string;
  action?: { action: 'join-call' | 'call-back'; label: string } | null;
  watch: { label: string; ids: string } | null;
}

export function cardKey(view: CardView): string;
export function callCard(
  record: CallRecord,
  live: { count: number } | undefined,
  recorded: string[],
): CardView;
export function recordingCard(
  record: CardRecord & { stopped?: number },
  isLive: boolean,
  local: string,
): CardView;
