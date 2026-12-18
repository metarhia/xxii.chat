class Draft {
  constructor() {
    this.text = '';
    this.mentions = [];
    this.files = [];
    this.quote = '';
    this.fragment = '';
  }

  write(text, tags) {
    this.text = text;
    this.mentions = this.mentions.filter((mention) => tags.has(mention[0]));
  }

  choose(tag, peer) {
    const selected = new Map(this.mentions);
    selected.set(tag.toLowerCase(), peer);
    this.mentions = [...selected];
  }

  quoteTo(id, fragment) {
    this.quote = id;
    this.fragment = id ? fragment : '';
  }

  take() {
    const { text, mentions, files, quote, fragment } = this;
    this.text = '';
    this.mentions = [];
    this.files = [];
    this.quoteTo('', '');
    return { text, mentions, files, quote, fragment };
  }

  restore(taken) {
    const typed = this.text;
    this.text = typed ? `${taken.text}\n${typed}` : taken.text;
    const selected = new Map(taken.mentions.concat(this.mentions));
    this.mentions = [...selected];
    this.files = taken.files.concat(this.files);
    if (!this.quote) this.quoteTo(taken.quote, taken.fragment);
  }
}

export { Draft };
