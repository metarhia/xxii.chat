import type { Catalogue } from './locale.js';

declare const catalogues: { [tag: string]: Catalogue };
declare function applyWorkerLanguage(tag?: string): Promise<string>;

export { applyWorkerLanguage, catalogues };
