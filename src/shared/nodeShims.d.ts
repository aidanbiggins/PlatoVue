// Minimal Node typings for the server-only modules under src/shared. The app
// has no @types/node (it is a browser build); these files run only inside the
// Node bundle (server/assistant.bundle.mjs) and the Node test runner.
declare module 'zlib' {
  export function gzipSync(input: Uint8Array | string, options?: { level?: number }): Uint8Array;
  export function gunzipSync(input: Uint8Array): Uint8Array;
}

interface NodeBufferLike extends Uint8Array {
  toString(encoding?: string): string;
}
declare const Buffer: {
  from(input: string, encoding?: string): NodeBufferLike;
  from(input: Uint8Array | ArrayBuffer): NodeBufferLike;
  byteLength(input: string, encoding?: string): number;
};
