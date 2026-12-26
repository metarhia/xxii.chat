'use strict';

const { setTimeout: delay } = require('node:timers/promises');

const SERVICE = 'notifications';
const EVENT = 'Notification displayed';
const ISOLATES = /[\u2068\u2069]/g;

const noticeOf = ({ instanceId, eventMetadata }) => {
  const fields = eventMetadata.map(({ key, value }) => [key, value]);
  const { Title = '', Body = '' } = Object.fromEntries(fields);
  return { tag: instanceId, title: Title.replace(ISOLATES, ''), body: Body };
};

// Notifications that Chrome displayed for the context of a tab, as DevTools
// report them. A test must not poll `getNotifications` for one: Chrome loses
// a notification when a page lists them while it is being displayed
const watchNotices = async (browser, session) => {
  const shown = [];
  const received = 'BackgroundService.backgroundServiceEventReceived';
  browser.on(received, ({ backgroundServiceEvent: event }, sessionId) => {
    if (sessionId !== session || event.eventName !== EVENT) return;
    shown.push(noticeOf(event));
  });
  const service = SERVICE;
  await browser.request(
    'BackgroundService.startObserving',
    { service },
    session,
  );
  const record = { service, shouldRecord: true };
  await browser.request('BackgroundService.setRecording', record, session);
  const until = async (check, ms = 15000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = shown.find(check);
      if (found) return found;
      if (Date.now() > deadline) {
        const text = JSON.stringify(shown);
        throw new Error(`The notification was not displayed: ${text}`);
      }
      await delay(50);
    }
  };
  return { shown, until };
};

module.exports = { watchNotices };
