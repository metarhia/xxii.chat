type AdmissionState =
  'unknown' | 'requested' | 'accepted' | 'refused' | 'withdrawn';

interface AdmissionView {
  access: 'public' | 'private';
  state: AdmissionState;
  administrator: boolean;
  note: string;
  reason: string;
  at: number;
  until: number;
}

interface AdmissionChange {
  state: Exclude<AdmissionState, 'unknown'>;
  by: string;
  at: number;
  text: string;
}

interface AdmissionItem {
  userId: string;
  state: Exclude<AdmissionState, 'unknown'>;
  by: string;
  at: number;
  note: string;
  reason: string;
  history: AdmissionChange[];
}

interface AdmissionPage {
  items: AdmissionItem[];
  total: number;
}

type AdmissionAction = 'accept' | 'refuse' | 'withdraw';

interface AdmissionDecision {
  action: AdmissionAction;
  userId: string;
  reason: string;
}

interface AccessPage extends HTMLElement {
  set view(value: AdmissionView | null);
  set account(userId: string);
  set accounts(value: AdmissionPage);
  set busy(value: boolean);
  set error(text: string);
  done(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-access': AccessPage;
  }

  interface HTMLElementEventMap {
    'xxii-access-request': CustomEvent<{ note: string }>;
    'xxii-access-decide': CustomEvent<AdmissionDecision>;
    'xxii-access-filter': CustomEvent<string>;
    'xxii-access-more': CustomEvent<number>;
    'xxii-access-copy': CustomEvent<string>;
  }
}

export type {
  AdmissionState,
  AdmissionView,
  AdmissionChange,
  AdmissionItem,
  AdmissionPage,
  AdmissionAction,
  AdmissionDecision,
  AccessPage,
};
