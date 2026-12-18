import type { ChatItem } from './chat-lists.js';
import type { FullState } from './chat-states.js';

declare function settleDirect(state: FullState, changes: ChatItem[]): boolean;
declare function directChanges(
  base: ChatItem,
  changes: ChatItem[],
  discard?: (item: ChatItem) => void,
): ChatItem[];

export { settleDirect, directChanges };
