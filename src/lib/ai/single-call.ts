import type Anthropic from '@anthropic-ai/sdk';

/**
 * Model settings for the single-request AI features: chat, executive brief,
 * receipt OCR, WhatsApp classification and task-proof verification.
 *
 * This model always thinks before it answers. Thinking tokens count toward
 * `max_tokens`, so size that limit for the thinking plus the reply.
 */
export const SINGLE_CALL_MODEL = 'claude-opus-5-5';

/** These are short, latency-sensitive tasks: keep the thinking brief. */
export const SINGLE_CALL_OUTPUT_CONFIG = { effort: 'low' } as const;

/** `max_tokens` for calls that return a small JSON object. */
export const JSON_REPLY_MAX_TOKENS = 4096;

/**
 * Text of a reply, or '' if it has none (a refusal, or a reply cut off while
 * thinking). Thinking blocks can come first, so never read `content[0]`.
 */
export function replyText(content: Anthropic.ContentBlock[]): string {
  return content.map((block) => (block.type === 'text' ? block.text : '')).join('');
}
