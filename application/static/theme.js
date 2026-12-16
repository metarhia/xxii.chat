(() => {
  const initial = document.querySelector('meta[name="xxii-appearance"]');
  const [saved, text, density] = (initial?.content ?? '').split(',');
  const systemLight =
    saved === 'system' && matchMedia('(prefers-color-scheme: light)').matches;
  const theme = saved === 'light' || systemLight ? 'light' : 'dark';
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.text = text || 'm';
  root.dataset.density = density || 'comfortable';
  const scheme = document.querySelector('meta[name="color-scheme"]');
  const color = document.querySelector('meta[name="theme-color"]');
  if (scheme) scheme.content = theme;
  if (color) color.content = theme === 'light' ? '#eef1f4' : '#090a0c';
})();
