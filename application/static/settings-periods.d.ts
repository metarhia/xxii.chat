import type { NodeHistoryApi, NodeHistoryOverview } from './node-history.js';
import type {
  ClockConfirmation,
  PeriodsCheckRun,
  PeriodsClock,
} from './periods-api.js';

/** What an administrator sees of the node's periods. */
interface PeriodsAdmin {
  clock: PeriodsClock;
  /** Newest first, as far as read. */
  confirmations: ClockConfirmation[];
  /** Older confirmations remain. */
  more: boolean;
  run: { current: PeriodsCheckRun | null; last: PeriodsCheckRun | null };
}

interface PeriodsPage extends HTMLElement {
  set overview(value: NodeHistoryOverview | null);
  /** Null hides the part for administrators. */
  set admin(value: PeriodsAdmin | null);
  set busy(value: boolean);
  set error(text: string);
}

interface NodeHistoryUnit extends NodeHistoryApi {
  on(name: 'finding' | 'changed' | 'clock', listener: () => void): void;
  off(name: 'finding' | 'changed' | 'clock', listener: () => void): void;
}

interface NodeHistoryViewOptions {
  page: PeriodsPage;
  notify(text: string, type: 'info' | 'warning'): void;
  report(error: unknown): void;
  isAdministrator(): boolean;
  /** The confirmation before trusting the history again; a dialog by default. */
  ask?(options: {
    title: string;
    lines: string[];
    action: string;
  }): Promise<boolean>;
}

/**
 * Binds the worker unit `nodehistory` to the settings page. A finding no
 * tab showed yet gives one notice; the part for administrators is read
 * from the node only while the page is shown.
 */
declare class NodeHistoryView {
  constructor(options: NodeHistoryViewOptions);
  bind(api: NodeHistoryUnit | null): void;
  refresh(): Promise<void>;
  /** The page was shown or hidden. */
  toggle(isShown: boolean): void;
  confirm(): Promise<void>;
  /** Asks the administrator, then restarts the node's signed history. */
  restart(): Promise<void>;
  more(): Promise<void>;
  /** Asks the person, then trusts the history of the node in use again. */
  trust(): Promise<void>;
  /** Checks one entry at once and tells the result in plain words. */
  check(chat: string, seq: number): Promise<void>;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-periods': PeriodsPage;
  }

  interface HTMLElementEventMap {
    'xxii-periods-confirm': CustomEvent<undefined>;
    'xxii-periods-more': CustomEvent<undefined>;
    'xxii-periods-trust': CustomEvent<undefined>;
  }
}

export type {
  NodeHistoryUnit,
  NodeHistoryViewOptions,
  PeriodsAdmin,
  PeriodsPage,
};
export { NodeHistoryView };
