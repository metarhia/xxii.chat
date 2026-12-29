({
  name: 'Shared helpers',
  options: {},

  async run(t) {
    await t.test('An address is one IPv4 or one IPv6 /64', async () => {
      const { sourceOf } = lib.shared;
      const { strictEqual } = node.assert;
      const network = '2001:db8:0:1::/64';
      strictEqual(sourceOf({ source: '192.0.2.1' }), '192.0.2.1');
      strictEqual(sourceOf({ source: '::ffff:192.0.2.1' }), '192.0.2.1');
      strictEqual(sourceOf({ source: '2001:db8:0:1::1' }), network);
      strictEqual(sourceOf({ source: '2001:db8:0:1:ffff::2' }), network);
      strictEqual(sourceOf({ source: '2001:db8:0:2::1' }), '2001:db8:0:2::/64');
      strictEqual(sourceOf({}), '');
      strictEqual(sourceOf(null), '');
    });
  },
});
