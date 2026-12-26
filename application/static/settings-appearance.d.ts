interface AppearanceSettings {
  theme: 'system' | 'dark' | 'light';
  textSize: 's' | 'm' | 'l' | 'xl';
  density: 'comfortable' | 'compact';
  language: string;
}

type AppearanceChange = {
  [Name in keyof AppearanceSettings]: {
    name: Name;
    value: AppearanceSettings[Name];
  };
}[keyof AppearanceSettings];

interface AppearancePage extends HTMLElement {
  set settings(settings: AppearanceSettings);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-appearance': AppearancePage;
  }

  interface HTMLElementEventMap {
    'xxii-appearance-change': CustomEvent<AppearanceChange>;
  }
}

export {};
