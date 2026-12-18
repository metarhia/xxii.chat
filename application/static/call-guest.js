import { SignalRouter } from './call.js';

const METHODS = ['start', 'join', 'update', 'signal', 'ping', 'leave', 'end'];

const guestApi = (direct, conversation) => {
  const call = {};
  for (const method of METHODS) {
    call[method] = (args) => direct.dial({ conversation, method, args });
  }
  return { call, router: new SignalRouter() };
};

const guestEvent = (app, { name, data }) => {
  const session = app.callSession;
  const own = session?.api !== app.api && session?.call === data.call;
  const opening = app.callOpening?.api;
  if (!own && opening && !app.liveCalls.has(data.call)) {
    if (name === 'signal') opening.router.deliver(data);
    if (name === 'state' || name === 'ended') opening[name] = data;
    return;
  }
  if (name === 'ended' && (own || app.liveCalls.get(data.call)?.guest)) {
    app.onCallEnded(data);
    const book = app.callBook;
    if (book?.id === data.call) app.writeCallEnd(book, true);
  } else if (own && name === 'ringing') {
    if (data.state !== 'accepted') app.onRinging(data);
  } else if (own && name === 'state') {
    app.onCallActive({ ...data, count: data.participants.length }, true);
  }
  if (own) session.receive(name, data);
};

const crossed = async (app, chat, incoming) => {
  const session = app.callSession;
  if (session?.chat !== chat || session.api === app.api) return;
  const { call } = session;
  if (!incoming || call === incoming) return;
  app.ring.stop(incoming);
  if (call < incoming) {
    await app.callStage.join();
    return;
  }
  const owner = app.userId;
  const book = app.callBook;
  const camera = app.callStage.media.cameraOn;
  book.peak = 0;
  book.end(call);
  app.writeCallEnd(book, true);
  await session.api.call.end({ call });
  if (app.callSession && app.callSession !== session) return;
  if (!app.canJoinCall(chat, incoming, owner)) return;
  await app.enterCall(chat, { call: incoming, camera }, owner);
};

export { guestApi, guestEvent, crossed };
