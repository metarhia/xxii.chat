import type { DevicesModel } from './devices-view.js';

interface ReminderOptions {
  storage(): Pick<Storage, 'getItem' | 'setItem'> | null;
  model(): DevicesModel | null;
  paint(state: 'recovery' | 'removed' | ''): void;
  hasContact(): boolean;
}

declare function createRecoveryReminder(options: ReminderOptions): {
  refresh(): void;
  start(): void;
  later(): void;
};

export { createRecoveryReminder };
