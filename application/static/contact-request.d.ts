type ContactRequestState =
  | ''
  | 'incoming'
  | 'outgoing'
  | 'declined'
  | 'blocked';

interface ContactRequest extends HTMLElement {
  paint(chat: string, state: ContactRequestState): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-contact-request': ContactRequest;
  }

  interface HTMLElementEventMap {
    'xxii-contact-request-action': CustomEvent<
      'accept' | 'decline' | 'block' | 'unblock'
    >;
  }
}

export {};
