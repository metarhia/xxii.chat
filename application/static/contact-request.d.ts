/** The last three are groups: a request, a reader, a removed member. */
type ContactRequestState =
  | ''
  | 'incoming'
  | 'outgoing'
  | 'unconfirmed'
  | 'declined'
  | 'blocked'
  | 'none'
  | 'changed'
  | 'invited'
  | 'reader'
  | 'removed';

interface ContactRequest extends HTMLElement {
  /** `detail` is a second line, such as who added the account. */
  paint(chat: string, state: ContactRequestState, detail?: string): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-contact-request': ContactRequest;
  }

  interface HTMLElementEventMap {
    'xxii-contact-request-action': CustomEvent<
      | 'accept'
      | 'decline'
      | 'block'
      | 'unblock'
      | 'request'
      | 'verify'
      | 'leave'
      | 'delete'
    >;
  }
}

export {};
