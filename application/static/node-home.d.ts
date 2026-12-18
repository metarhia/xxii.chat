interface Home {
  endpoint: string;
  fingerprint: string;
  replica: string;
}
declare function originOf(endpoint: string): string;
declare function isReplica(value: unknown): value is string;
declare function isHome(value: unknown): value is Home;
declare function sameHome(a: Home, b: Home): boolean;
declare function isReachable(endpoint: string, here?: string): boolean;
export { Home, originOf, isReplica, isHome, sameHome, isReachable };
