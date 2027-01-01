/**
 * Reads the SSE body of POST /api/ai/chat and returns the full reply.
 *
 * The route answers 200 before it calls the model, so a failed call only shows
 * up inside the stream, as `{ error }`. This throws on it, and on a stream that
 * ends with no text, so callers show an error and not an empty bubble.
 */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onText: (replySoFar: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    // The last piece may be half a line: keep it for the next chunk
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6);
      if (data === '[DONE]') continue;

      const event = JSON.parse(data) as { text?: string; error?: string };
      if (event.error) throw new Error(event.error);
      if (event.text) {
        reply += event.text;
        onText(reply);
      }
    }
  }

  if (!reply) throw new Error('empty chat reply');
  return reply;
}
