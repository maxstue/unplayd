import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { H3Event } from "h3";

/**
 * Reads the request body, holding at most `maxBytes` whatever length was declared.
 *
 * @param event - The incoming {@link H3Event}.
 * @param maxBytes - Largest accepted body.
 * @returns The body, or `undefined` as soon as it exceeds `maxBytes`.
 */
export async function readLimited(event: H3Event, maxBytes: number) {
  const webBody = event.web?.request?.body;
  const stream = webBody
    ? Readable.fromWeb(webBody as NodeReadableStream<Uint8Array>)
    : event.node.req;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // Keep the connection open after an early exit, so the 413 can still be sent.
    for await (const chunk of stream.iterator({
      destroyOnReturn: false,
    }) as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) {
        return undefined;
      }
      chunks.push(chunk);
    }
  } finally {
    stream.resume();
  }
  return Buffer.concat(chunks);
}
