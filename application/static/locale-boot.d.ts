declare function storedLanguage(): string;
declare function applyDocumentLanguage(tag?: string): void;
declare function bootLanguage(): Promise<void>;

export { applyDocumentLanguage, bootLanguage, storedLanguage };
