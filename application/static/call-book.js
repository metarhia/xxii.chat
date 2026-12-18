class CallBook {
  constructor(id, chat, isHost, nick) {
    this.id = id;
    this.chat = chat;
    this.isHost = isHost;
    this.joined = false;
    this.ended = false;
    this.closed = false;
    this.phase = '';
    this.peak = 1;
    this.names = nick ? [nick] : [];
  }

  raise(call, count) {
    if (call === this.id && count > this.peak) this.peak = count;
  }

  noteRoster(state) {
    if (state?.call !== this.id) return;
    const list = Array.isArray(state.participants) ? state.participants : [];
    this.raise(this.id, list.length);
    for (const item of list) {
      const nick = typeof item?.nick === 'string' ? item.nick : '';
      if (nick !== '' && !this.names.includes(nick)) this.names.push(nick);
    }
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
    const names = this.names.join(', ');
    return { ended: Date.now(), peak: this.peak, names };
  }
}

export { CallBook };
