import { bootLanguage } from './locale-boot.js';

await bootLanguage();
if (document.body.classList.contains('watch-page')) await import('./watch.js');
else await import('./domain.js');
