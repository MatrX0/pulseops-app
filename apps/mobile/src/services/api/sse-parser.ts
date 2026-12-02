import { streamEventSchema, type StreamEvent } from '@pulseops/shared';

/**
 * Incremental Server-Sent Events parser: feed it decoded text chunks as they
 * arrive and it returns the complete, schema-valid events. Comment lines
 * (`: keep-alive`) and unknown events are skipped.
 */
export function createSseParser() {
  let buffer = '';
  return {
    push(chunk: string): StreamEvent[] {
      buffer += chunk.replace(/\r\n?/g, '\n');
      const events: StreamEvent[] = [];
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data !== '') {
          try {
            const parsed = streamEventSchema.safeParse(JSON.parse(data));
            if (parsed.success) events.push(parsed.data);
          } catch {
            // malformed frame: ignore, the stream continues
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
      return events;
    },
  };
}
