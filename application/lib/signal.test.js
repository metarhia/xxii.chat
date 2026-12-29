({
  name: 'Relayed RTC frames',
  options: {},

  async run(t) {
    const SOURCE = 'a'.repeat(64);
    const TARGET = 'b'.repeat(64);
    const base = {
      protocol: 'metacom:rtc',
      version: 1,
      source: SOURCE,
      target: TARGET,
      generation: '00000000-0000-4000-8000-000000000001',
    };
    const description = { type: 'offer', sdp: 'v=0' };
    const candidate = { candidate: 'candidate:1', sdpMid: '0' };
    const check = (fields) =>
      lib.signal.frameOf({ ...base, ...fields }, SOURCE, TARGET);
    const plain = (value) => JSON.parse(JSON.stringify(value));

    const accepts = (fields, expected = fields) => {
      const frame = check(fields);
      node.assert.notStrictEqual(frame, null);
      node.assert.deepStrictEqual(
        plain(frame),
        plain({ ...base, ...expected }),
      );
    };
    const refuses = (list) => {
      for (const fields of list) {
        node.assert.strictEqual(check(fields), null, JSON.stringify(fields));
      }
    };

    await t.test('only the known fields pass', async () => {
      accepts({ description });
      accepts({ description, extra: 1 }, { description });
      const told = { ...description, extra: 1 };
      accepts({ description: told }, { description });
      accepts({ candidate });
      accepts({ candidate: { ...candidate, extra: 1 } }, { candidate });
      accepts({ description, media: { 0: 'camera' } });
    });

    await t.test('the frame belongs to this sender and target', async () => {
      refuses([
        { description, source: TARGET },
        { description, target: SOURCE },
        { description, protocol: 'metacom:other' },
        { description, version: 2 },
        { description, generation: 'other' },
        {},
        { description, candidate },
      ]);
      const own = { ...base, target: SOURCE, description };
      node.assert.strictEqual(lib.signal.frameOf(own, SOURCE, SOURCE), null);
      node.assert.strictEqual(lib.signal.frameOf(null, SOURCE, TARGET), null);
    });

    await t.test('a description is bounded in bytes', async () => {
      const sized = (sdp) => ({ description: { type: 'answer', sdp } });
      accepts(sized('x'.repeat(65_536)));
      accepts(sized('\u0439'.repeat(32_768)));
      refuses([
        sized('x'.repeat(65_537)),
        sized('\u0439'.repeat(32_769)),
        sized(''),
        sized(null),
        { description: { type: 'rollback', sdp: 'v=0' } },
        { description: null },
        { description: null, candidate },
      ]);
    });

    await t.test('optional fields of a candidate may be absent', async () => {
      const line = { candidate: 'candidate:1' };
      const full = { sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'abcd' };
      const empty = { sdpMid: null, sdpMLineIndex: null };
      accepts({ candidate: line });
      accepts({ candidate: { ...line, ...full } });
      accepts({ candidate: { ...line, ...empty, usernameFragment: null } });
      refuses([
        { candidate: null },
        { candidate: { sdpMid: '0' } },
        { candidate: { candidate: '\u0439'.repeat(1025) } },
        { candidate: { ...line, sdpMid: 'x'.repeat(65) } },
        { candidate: { ...line, sdpMLineIndex: -1 } },
        { candidate: { ...line, sdpMLineIndex: 65_536 } },
        { candidate: { ...line, usernameFragment: 'x'.repeat(257) } },
      ]);
    });

    await t.test('media names the sections of an offer', async () => {
      const answer = { type: 'answer', sdp: 'v=0' };
      const many = Object.fromEntries(
        Array.from({ length: 9 }, (_, mid) => [mid, 'camera']),
      );
      refuses([
        { description: answer, media: { 0: 'camera' } },
        { candidate, media: { 0: 'camera' } },
        { description, media: null },
        { description, media: {} },
        { description, media: ['camera'] },
        { description, media: many },
        { description, media: { 0: 'not a slot' } },
      ]);
    });
  },
});
