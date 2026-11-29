interface NotificationSettings {
  ring: boolean;
  ringVolume: number;
  notifyCalls: boolean;
  notifyDirect: boolean;
  notifyReplies: boolean;
  notifyText: boolean;
  callToasts: boolean;
}

type NotificationSettingsChange = {
  [Name in keyof NotificationSettings]: {
    name: Name;
    value: NotificationSettings[Name];
  };
}[keyof NotificationSettings];

interface NotificationsPage extends HTMLElement {
  set settings(settings: NotificationSettings);
  refreshPermission(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-notifications': NotificationsPage;
  }

  interface HTMLElementEventMap {
    'xxii-notifications-change': CustomEvent<NotificationSettingsChange>;
  }
}

export {};
