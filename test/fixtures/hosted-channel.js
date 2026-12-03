'use strict';

const { run, wait } = require('../harness.js');

const scopeOf = ({ entity, id }) => `hosted:${entity}:${id}`;

const hostedEnvironment = (...channels) => ({
  XXII_HOSTED: ['hosted:chat:general', ...channels.map(scopeOf)].join(','),
});

const waitForHosting = (browser, session) =>
  wait(
    browser,
    session,
    `return Boolean(app.connected && app.userId && app.api?.hosted &&
      (await app.api.hosted.state()).connection === 'ready');`,
    30000,
  );

const waitForChannel = (browser, session, channel) =>
  wait(
    browser,
    session,
    `const record = app.replica.get(${JSON.stringify(channel.id)});
    return record?.name === ${JSON.stringify(channel.name)};`,
    30000,
  );

const createHostedChannel = async (browser, session, channel) => {
  await waitForHosting(browser, session);
  await run(
    browser,
    session,
    `const { entity, id, name, icon } = ${JSON.stringify(channel)};
    await app.api.chat.assign({
      entity, target: id, fields: { name, icon, owner: app.userId, created: 1 },
    });
    await app.api.chat.flush();`,
  );
  await waitForChannel(browser, session, channel);
};

const selectHostedChannel = async (browser, session, channel) => {
  await waitForHosting(browser, session);
  await run(
    browser,
    session,
    `const scope = ${JSON.stringify(scopeOf(channel))};
    const expected = (await app.api.hosted.state()).key;
    await app.api.hosted.select({ expected, scope, selected: true });
    await app.api.chat.flush();`,
  );
  await waitForChannel(browser, session, channel);
};

module.exports = {
  hostedEnvironment,
  createHostedChannel,
  selectHostedChannel,
};
