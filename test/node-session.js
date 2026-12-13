'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { Metacom } = require('metacom');
const { openFiles, KeyStore, exportKey, digest } = require('globalstorage');
const { ORIGIN, startCallServer, stopServer } = require('./harness.js');

const required = (verify) => ({ protection: { session: 'required', verify } });

test('the node answers a session with its node identity key', async (t) => {
  const server = await startCallServer(t);
  const seen = [];
  const verify = async (peer) => {
    seen.push({
      fingerprint: peer.fingerprint,
      pem: await exportKey(peer.key, 'pem'),
      role: peer.role,
    });
    return true;
  };
  const url = ORIGIN.replace(/^http/, 'ws');
  const metacom = await Metacom.connect(url, required(verify));
  const { endpoint } = metacom.protection;
  metacom.close();
  assert.equal(endpoint.state, 'established');
  assert.equal(endpoint.peer.verified, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].role, 'responder');
  assert.equal(endpoint.peer.fingerprint, seen[0].fingerprint);
  await stopServer(server);
  const files = await openFiles(path.join(server.xxiiData, 'globalstorage'));
  try {
    const keys = new KeyStore(files);
    const pem = await keys.export('xxii-node-identity', 'pem');
    assert.equal(seen[0].pem, pem);
    const pin = await digest('xxii:node:key:1', pem);
    assert.equal(await digest('xxii:node:key:1', seen[0].pem), pin);
  } finally {
    await files.close();
  }
});

test('the node refuses a session whose key the client rejects', async (t) => {
  await startCallServer(t);
  const url = ORIGIN.replace(/^http/, 'ws');
  const rejecting = required(async () => false);
  await assert.rejects(Metacom.connect(url, rejecting), {
    code: 'EUNTRUSTED',
  });
});
