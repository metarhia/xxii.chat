const operatorDeviceIds = [
  '86b6b1ca3de1f4ec4c7435cb2d59a962ef51294e32d95c2cdf379a38f18d6f1e',
];

({
  resources: (process.env.XXII_HOSTED ?? 'hosted:chat:general')
    .split(',')
    .map((item) => item.trim()),
  operators: operatorDeviceIds.length
    ? operatorDeviceIds
    : (process.env.XXII_HOSTING_OPERATORS ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
});
