interface Contribution {
  slot: string;
  user: string;
  canonical: boolean;
  active: boolean;
}

declare function same(author: string): string;
declare function settle(items: Contribution[]): Map<string, Set<string>>;

export { Contribution, same, settle };
