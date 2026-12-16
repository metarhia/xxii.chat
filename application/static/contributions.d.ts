interface Contribution {
  slot: string;
  user: string;
  active: boolean;
}

declare function settle(items: Contribution[]): Map<string, Set<string>>;

export { Contribution, settle };
