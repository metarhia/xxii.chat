interface DashboardQuota {
  usage: number;
  quota: number;
}

interface DashboardStorageRow {
  label: string;
  bytes: number;
}

interface DashboardSnapshot {
  status: string;
  peers: number;
  unread: number;
}

interface DashboardStorage {
  rows: DashboardStorageRow[] | null;
  quota: DashboardQuota | null;
  recordings: number;
}

interface Dashboard extends HTMLElement {
  paint(snapshot: DashboardSnapshot): void;
  paintStorage(details: DashboardStorage | null): void;
  clear(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-dashboard': Dashboard;
  }
}

export {};
