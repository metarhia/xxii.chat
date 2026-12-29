import { MESSAGE_LENGTH } from './chat-entry.js';

class CallBook {
  #names = new Map();
  #length = 0;

  constructor(id, chat, isHost, nick, peer) {
    this.id = id;
    this.chat = chat;
    this.isHost = isHost;
    this.joined = false;
    this.ended = false;
    this.closed = false;
    this.phase = '';
    this.peak = 1;
    this.#note(peer, nick);
  }

  #note(peer, nick) {
    if (!peer || typeof nick !== 'string' || !nick || this.#names.has(peer)) {
      return;
    }
    const name = nick.normalize('NFC');
    if (this.#length + name.length > MESSAGE_LENGTH) return;
    this.#length += name.length;
    this.#names.set(peer, name);
  }

  raise(call, count) {
    if (call === this.id && count > this.peak) this.peak = count;
  }

  noteRoster(state) {
    if (state?.call !== this.id) return;
    const list = Array.isArray(state.participants) ? state.participants : [];
    this.raise(this.id, list.length);
    for (const item of list) this.#note(item?.peer, item?.nick);
  }

  follow(phase) {
    this.phase = phase;
    if (phase === 'joined') this.joined = true;
  }

  end(call) {
    if (call !== this.id) return false;
    this.ended = true;
    return this.phase === 'idle';
  }

  miss(call) {
    if (call !== this.id || this.closed) return false;
    this.ended = true;
    return this.peak === 1;
  }

  close(hasJoined) {
    if (this.closed || !hasJoined || !this.ended) return null;
    this.closed = true;
    const names = Array.from(this.#names.values());
    return { ended: Date.now(), peak: this.peak, names };
  }
}

export { CallBook };
