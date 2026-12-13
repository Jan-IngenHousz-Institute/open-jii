// Vite substitutes these public constants in both SSR and browser bundles.
declare const __APP_VERSION__: string;
declare const __APP_REVISION__: string;

export const appVersion = __APP_VERSION__;
export const appRevision = __APP_REVISION__;
