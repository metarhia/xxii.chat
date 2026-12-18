type Mention = [tag: string, peer: string];

interface TakenDraft {
  text: string;
  mentions: Mention[];
  files: File[];
  quote: string;
  fragment: string;
}

declare class Draft {
  text: string;
  mentions: Mention[];
  files: File[];
  quote: string;
  fragment: string;
  write(text: string, tags: Set<string>): void;
  choose(tag: string, peer: string): void;
  quoteTo(id: string, fragment: string): void;
  take(): TakenDraft;
  restore(taken: TakenDraft): void;
}

export { Draft, Mention, TakenDraft };
