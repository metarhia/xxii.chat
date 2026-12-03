({
  resources: (process.env.XXII_HOSTED ?? 'hosted:chat:general')
    .split(',')
    .map((item) => item.trim()),
  operators: (process.env.XXII_HOSTING_OPERATORS ?? '')
    .split(',')
    .map((item) => item.trim()),
});
