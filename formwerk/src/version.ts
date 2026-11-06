// Programmversion für die Anzeige (Titelleiste) – setzt vite aus package.json ein, in Node-Tests „dev“
declare const __FORMWERK_VERSION__: string | undefined;
export const VERSION: string = typeof __FORMWERK_VERSION__ !== "undefined" ? __FORMWERK_VERSION__ : "dev";
