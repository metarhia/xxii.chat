import { userName } from './names.js';
import { markdownLinks, parseMarkdown } from './markdown.js';
import { MAX_MENTION_TARGETS, readMentionTargets } from './chat.js';
import { openCollection } from './collection-dialog.js';
import { invitationQr, readInvitationImage } from './invitation-qr.js';
import { qrSvg } from './qr.js';
import { canScan, scanPhoto, startScan } from './pairing-scan.js';
import { button, element } from './view.js';

const PEER = /^[a-z0-9-]{1,64}$/i;
const MENTION = /^\/\?mention=([a-z0-9-]{1,64})$/i;

const isContactPeer = (peer) => typeof peer === 'string' && PEER.test(peer);
const TAG = /(?<![\p{L}\p{M}\p{N}_@#-])[@#][\p{L}\p{M}\p{N}_-]+/gu;

const mentionTag = (nick) => {
  const slug = userName(nick)
    .slice(1)
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_');
  return `@${slug || 'contact'}`;
};

const visitText = (nodes, map) =>
  nodes.flatMap((node) => {
    if (Array.isArray(node)) return [visitText(node, map)];
    if (node.type === 'text') return map(node);
    if (node.type !== 'link' && node.type !== 'quote') {
      for (const key of ['children', 'items', 'head', 'rows']) {
        if (node[key]) node[key] = visitText(node[key], map);
      }
    }
    return [node];
  });

const mentionTags = (text) =>
  new Set(Array.from(text.matchAll(TAG), ([tag]) => tag.toLowerCase()));

const resolveMentions = (text, contacts, selected = new Map()) => {
  const peers = new Map();
  for (const { peer, nick } of contacts) {
    if (!isContactPeer(peer)) continue;
    const tag = mentionTag(nick).toLowerCase();
    peers.set(tag, peers.has(tag) ? '' : peer);
  }
  const references = new Map();
  visitText(parseMarkdown(text), (node) => {
    for (const tag of mentionTags(node.text)) {
      const peer = selected.get(tag) || peers.get(tag);
      if (peer && references.size < MAX_MENTION_TARGETS) {
        references.set(tag, peer);
      }
    }
    return [node];
  });
  return JSON.stringify([...references]);
};

const markMentions = (blocks, value) => {
  const targets = readMentionTargets(value);
  if (!targets?.size) return;
  visitText(blocks, (node) => {
    const items = [];
    let start = 0;
    for (const { 0: tag, index } of node.text.matchAll(TAG)) {
      const peer = targets.get(tag.toLowerCase());
      if (!peer) continue;
      if (index > start) {
        items.push({ type: 'text', text: node.text.slice(start, index) });
      }
      items.push({
        type: 'link',
        href: `/?mention=${peer}`,
        children: [{ type: 'text', text: tag }],
      });
      start = index + tag.length;
    }
    if (start === 0) return [node];
    if (start < node.text.length) {
      items.push({ type: 'text', text: node.text.slice(start) });
    }
    return items;
  });
};

const mentions = ({ content, title, mentions: value }) => {
  const targets = readMentionTargets(value);
  const text = [title, content].filter(Boolean).join('\n');
  const peers = new Set();
  if (targets?.size) {
    visitText(parseMarkdown(text), (node) => {
      for (const tag of mentionTags(node.text)) {
        const peer = targets.get(tag);
        if (peer) peers.add(peer);
      }
      return [node];
    });
  }
  if (text.includes('/?mention=')) {
    for (const href of markdownLinks(text)) {
      const match = MENTION.exec(href);
      if (match) peers.add(match[1]);
    }
  }
  return peers;
};

const inviteUrl = (peer) => {
  const params = new URLSearchParams({ contact: peer });
  return `${location.origin}/?${params}`;
};

const contactLink = () => {
  const peer = new URLSearchParams(location.search).get('contact');
  return isContactPeer(peer) ? peer : '';
};

const linkField = (name, value = '') => {
  const field = element('input');
  field.setAttribute('aria-label', name);
  field.value = value;
  field.readOnly = !!value;
  field.autocomplete = 'off';
  field.spellcheck = false;
  return field;
};

const section = (label) => {
  const box = element('div', 'pairing-rows');
  box.append(element('p', '', label));
  return box;
};

const largeInvitation = async (file) => {
  const image = await createImageBitmap(file);
  try {
    const { width, height } = image;
    const scale = Math.min(1, 1280 / Math.max(width, height));
    const canvas = element('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return readInvitationImage(pixels);
  } finally {
    image.close();
  }
};

const shareContact = ({ api, expected, copy, open }) => {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = openCollection('Invite contact', (body, close) => {
    const note = element('p', 'hint');
    const warn = (error) => {
      if (signal.aborted) return;
      note.textContent =
        error?.code === 'conversation/quota'
          ? 'Withdraw an invitation first.'
          : 'Could not open the invitation. Try again.';
    };
    const local = section('On this node');
    const url = inviteUrl(expected.userId);
    local.append(
      linkField('Contact link', url),
      button('Copy link', () => {
        copy(url);
        close();
      }),
    );
    const share = section('On another node');
    const list = element('div');
    const row = ({ hash, expires, link }) => {
      const line = element('div');
      if (link) {
        const image = element('img', 'pairing-qr');
        image.alt = 'Contact invitation QR code';
        const svg = qrSvg(invitationQr(link));
        image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
        line.append(
          image,
          linkField('Your invitation', link),
          button('Copy invitation', () => copy(link)),
        );
      }
      const time = new Date(expires).toLocaleString();
      const until = element('span', '', `Expires ${time}`);
      const withdraw = button('Withdraw', async () => {
        try {
          await api.withdraw({ hash, expected });
          line.remove();
          note.textContent = 'Withdrawal saved.';
        } catch (error) {
          warn(error);
        }
      });
      line.append(until, withdraw);
      return line;
    };
    const make = button('Create invitation', async () => {
      make.disabled = true;
      try {
        const result = await api.invite({ expected });
        if (!signal.aborted) list.prepend(row(result));
      } catch (error) {
        warn(error);
      } finally {
        make.disabled = false;
      }
    });
    share.append(element('p', '', 'One use. Valid for 7 days.'), make, list);
    api
      .invitations({ expected })
      .then((items) => {
        if (!signal.aborted) list.append(...items.map(row));
      })
      .catch(warn);
    const use = section('Use an invitation');
    const field = linkField('Invitation link');
    field.placeholder = 'Paste the link';
    const take = (link) => {
      if (signal.aborted) return;
      if (!link) return void warn();
      close();
      open(link);
    };
    use.append(
      field,
      button('Open link', () => take(field.value.trim())),
    );
    if (canScan()) {
      const scan = button('Scan QR code', () => {
        const video = element('video', 'pairing-qr');
        video.muted = true;
        video.playsInline = true;
        scan.replaceWith(video);
        startScan(video, take, signal).catch(warn);
      });
      use.append(scan);
    }
    const photo = element('input');
    photo.type = 'file';
    photo.accept = 'image/*';
    photo.onchange = () => {
      const [file] = photo.files;
      if (!file) return;
      scanPhoto(file)
        .then((link) => link ?? largeInvitation(file))
        .then(take)
        .catch(warn);
    };
    use.append(button('Open QR image', () => photo.click()));
    body.append(share, local, use, note);
  });
  dialog.addEventListener('close', () => controller.abort(), { once: true });
};

const chooseMention = (contacts, insert) => {
  openCollection('Mention someone', (body, close) => {
    const select = element('select');
    select.setAttribute('aria-label', 'Contact');
    for (const { peer, nick } of contacts) {
      if (!isContactPeer(peer)) continue;
      const option = element(
        'option',
        '',
        `${userName(nick)} · ${peer.slice(0, 8)}`,
      );
      option.value = peer;
      select.append(option);
    }
    const add = button('Insert mention', () => {
      const contact = contacts.find(({ peer }) => peer === select.value);
      if (!contact) return;
      close();
      insert(mentionTag(contact.nick), contact.peer);
    });
    add.disabled = select.options.length === 0;
    const tools = element('div', 'collection-toolbar');
    tools.append(select, add);
    body.append(tools);
  });
};

export {
  isContactPeer,
  shareContact,
  contactLink,
  mentions,
  markMentions,
  mentionTags,
  resolveMentions,
  chooseMention,
};
