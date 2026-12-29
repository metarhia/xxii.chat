'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { open } = require('./recording-edit-fixture.js');

const HOLE_MS = 1200;
const TURN_MS = 1500;
const TURNS = 8;
const SETTLE_TURNS = 3;
const APART_MS = 700;

const watchScript = `
  const { fillLive } = await import('/live-sound.js');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext('2d');
  let turn = 0;
  const painter = setInterval(() => {
    context.fillStyle = 'rgb(' + colors[turn % 4] + ')';
    context.fillRect(0, 0, 320, 180);
    context.fillStyle = 'hsl(' + performance.now() % 360 + ' 80% 50%)';
    context.fillRect(0, 0, 8, 8);
  }, 30);
  const audio = new AudioContext({ sampleRate: 48000 });
  await audio.resume();
  const oscillator = audio.createOscillator();
  const output = audio.createMediaStreamDestination();
  oscillator.connect(output);
  oscillator.start();
  const show = (next) => {
    turn = next;
    oscillator.frequency.value = 500 + 300 * (next % 4);
  };
  show(0);
  let isPlain = false;
  const [plain] = output.stream.getAudioTracks();
  const sound = fillLive(plain, () => { isPlain = true; });
  const [picture] = canvas.captureStream(30).getVideoTracks();
  const stream = new MediaStream([picture, sound.track]);
  const [sender, viewer] = [new RTCPeerConnection(), new RTCPeerConnection()];
  sender.onicecandidate = (event) => viewer.addIceCandidate(event.candidate);
  viewer.onicecandidate = (event) => sender.addIceCandidate(event.candidate);
  const got = new MediaStream();
  viewer.ontrack = ({ track }) => got.addTrack(track);
  for (const track of stream.getTracks()) sender.addTrack(track, stream);
  await sender.setLocalDescription(await sender.createOffer());
  await viewer.setRemoteDescription(sender.localDescription);
  await viewer.setLocalDescription(await viewer.createAnswer());
  await sender.setRemoteDescription(viewer.localDescription);
  while (viewer.connectionState !== 'connected') await wait(50);
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = got;
  document.body.append(video);
  await video.play();
  const hearing = new AudioContext({ sampleRate: 48000 });
  await hearing.resume();
  const ear = hearing.createAnalyser();
  ear.fftSize = 1024;
  const heard = new MediaStream(got.getAudioTracks());
  hearing.createMediaStreamSource(heard).connect(ear);
  const samples = new Float32Array(960);
  const eye = document.createElement('canvas').getContext('2d');
  const levelOf = (pitch) => {
    let [x, y] = [0, 0];
    for (const [i, sample] of samples.entries()) {
      const phase = 2 * Math.PI * pitch * i / 48000;
      x += sample * Math.cos(phase);
      y += sample * Math.sin(phase);
    }
    return 2 * Math.hypot(x, y) / samples.length;
  };
  const isHeard = (step) => {
    ear.getFloatTimeDomainData(samples);
    return levelOf(500 + 300 * step) > 0.2;
  };
  const isSeen = (step) => {
    eye.drawImage(video, 160, 90, 1, 1, 0, 0, 1, 1);
    const { data } = eye.getImageData(0, 0, 1, 1);
    return colors[step].every((value, i) => Math.abs(value - data[i]) < 100);
  };
  const turnOf = async (next) => {
    const from = performance.now();
    const found = { heard: null, seen: null };
    show(next);
    while (performance.now() - from < ${TURN_MS}) {
      const time = Math.round(performance.now() - from);
      if (isHeard(next % 4)) found.heard ??= time;
      if (isSeen(next % 4)) found.seen ??= time;
      await wait(10);
    }
    return found;
  };
  await wait(2000);
  let next = 1;
  let before = await turnOf(next++);
  const isSettled = ({ heard, seen }) =>
    heard !== null && seen !== null && Math.abs(heard - seen) < 250;
  while (next < 14 && !isSettled(before)) {
    before = await turnOf(next++);
  }
  await audio.suspend();
  await wait(${HOLE_MS});
  await audio.resume();
  const after = [];
  for (let i = 0; i < ${TURNS}; i++) after.push(await turnOf(next++));
  clearInterval(painter);
  sound.stop();
  sender.close();
  viewer.close();
  video.remove();
  await audio.close();
  await hearing.close();
  return { isPlain, before, after };`;

test(
  'a viewer hears the sound with its picture after a hole',
  { timeout: 90000 },
  async (t) => {
    const run = await open(t);
    const { isPlain, before, after } = await run(watchScript);
    t.diagnostic(JSON.stringify({ before, after }));
    assert.equal(isPlain, false);
    for (const { heard, seen } of [before, ...after.slice(SETTLE_TURNS)]) {
      const text = `heard after ${heard} ms, seen after ${seen} ms`;
      assert.ok(heard !== null && seen !== null, text);
      assert.ok(Math.abs(heard - seen) <= APART_MS, text);
    }
  },
);
