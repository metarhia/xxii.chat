import type { LockSettings } from './session-rules.js';

interface SecurityAction {
  action: 'enable' | 'change' | 'disable' | 'lock';
  current?: string;
  password?: string;
  repeat?: string;
}

interface SecurityPage extends HTMLElement {
  set state(value: 'unprotected' | 'locked' | 'unlocked');
  set policy(value: LockSettings);
  set busy(value: boolean);
  set error(text: string);
  done(): void;
}

export type { SecurityAction, SecurityPage };
