// Just enough Node for the tests that read screenshots from disk.
declare module 'node:fs' {
  export function existsSync(p: string): boolean;
  export function readFileSync(p: string, enc: 'utf8'): string;
  export function readFileSync(p: string): Uint8Array;
  export function writeFileSync(p: string, d: string): void;
}
declare const process: { env: Record<string, string | undefined> };
