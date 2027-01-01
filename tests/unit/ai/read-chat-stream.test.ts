import { describe, expect, it, vi } from 'vitest';
import { readChatStream } from '@/lib/ai/read-chat-stream';

function body(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe('readChatStream', () => {
  it('returns the reply and reports it as it grows', async () => {
    const onText = vi.fn();
    const reply = await readChatStream(
      body('data: {"text":"Hola"}\n\n', 'data: {"text":" mundo"}\n\ndata: [DONE]\n\n'),
      onText,
    );
    expect(reply).toBe('Hola mundo');
    expect(onText.mock.calls).toEqual([['Hola'], ['Hola mundo']]);
  });

  it('keeps an event that arrives split across two chunks', async () => {
    await expect(readChatStream(body('data: {"te', 'xt":"Hola"}\n\n'), vi.fn())).resolves.toBe('Hola');
  });

  it('throws on an error event, even after some text', async () => {
    await expect(readChatStream(body('data: {"error":"Stream failed"}\n\n'), vi.fn())).rejects.toThrow('Stream failed');
    await expect(
      readChatStream(body('data: {"text":"Ho"}\n\ndata: {"error":"Stream failed"}\n\n'), vi.fn()),
    ).rejects.toThrow('Stream failed');
  });

  it('throws when the stream ends with no text', async () => {
    await expect(readChatStream(body('data: [DONE]\n\n'), vi.fn())).rejects.toThrow('empty chat reply');
  });
});
