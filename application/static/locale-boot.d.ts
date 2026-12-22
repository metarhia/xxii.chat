declare function storedLanguage(): string;
declare function applyDocumentLanguage(): void;
declare function bootLanguage(): Promise<string>;

export { applyDocumentLanguage, bootLanguage, storedLanguage };
