'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadSpeech = () => import('../application/static/speech.js');

const voice = (name, lang, localService) => ({
  name,
  lang,
  localService,
  default: false,
});

const stubSynthesis = (t, voices) => {
  const spoken = [];
  const synthesis = {
    getVoices: () => voices,
    speak: (utterance) => {
      spoken.push(utterance);
      queueMicrotask(() => utterance.onend());
    },
    cancel: () => {},
    addEventListener: () => {},
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const saved = [
    globalThis.speechSynthesis,
    globalThis.SpeechSynthesisUtterance,
  ];
  globalThis.speechSynthesis = synthesis;
  globalThis.SpeechSynthesisUtterance = Utterance;
  t.after(() => {
    [globalThis.speechSynthesis, globalThis.SpeechSynthesisUtterance] = saved;
  });
  return spoken;
};

const stubRecognition = (t, status) => {
  const started = [];
  class Recognition {
    static available() {
      return Promise.resolve(status);
    }

    start() {
      started.push(this);
      queueMicrotask(() => {
        this.onresult({
          results: [
            Object.assign([{ transcript: 'hi' }], {
              isFinal: true,
            }),
          ],
        });
        this.onend();
      });
    }

    stop() {
      this.stopped = true;
    }

    abort() {
      this.stopped = true;
    }
  }
  if (status === null) delete Recognition.available;
  const saved = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = Recognition;
  t.after(() => {
    globalThis.SpeechRecognition = saved;
  });
  return started;
};

const signal = () => new AbortController().signal;

test('read aloud without the service uses only a local voice', async (t) => {
  const { speak, LOCAL_ONLY } = await loadSpeech();
  const remote = voice('remote', 'en-US', false);
  const local = voice('local', 'en-US', true);
  const spoken = stubSynthesis(t, [remote, local]);
  await speak('one', 'en-US', signal());
  assert.equal(spoken[0].voice, local);
  await speak('two', 'en-US', signal(), true);
  assert.equal(spoken[1].voice, local);
  const none = stubSynthesis(t, [remote]);
  await assert.rejects(speak('three', 'en-US', signal()), {
    code: LOCAL_ONLY,
  });
  assert.equal(none.length, 0);
  await speak('four', 'en-US', signal(), true);
  assert.equal(none[0].voice, remote);
});

test('recognition without the service needs local processing', async (t) => {
  const { recognize, LOCAL_ONLY } = await loadSpeech();
  const none = stubRecognition(t, null);
  const refused = recognize({ language: 'en-US', signal: signal() });
  await assert.rejects(refused.result, { code: LOCAL_ONLY });
  assert.equal(none.length, 0);
  const missing = stubRecognition(t, 'unavailable');
  const cloud = recognize({ language: 'en-US', signal: signal(), cloud: true });
  assert.equal(await cloud.result, 'hi');
  assert.equal(missing[0].processLocally, undefined);
  const ready = stubRecognition(t, 'available');
  const local = recognize({ language: 'en-US', signal: signal() });
  assert.equal(await local.result, 'hi');
  assert.equal(ready[0].processLocally, true);
});
