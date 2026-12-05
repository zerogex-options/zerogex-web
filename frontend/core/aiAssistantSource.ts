// Which sign-ups arrived from an AI assistant, by their first-touch source
// (users.signup_utm_source, from the zgx_src cookie; core/utils.ts
// sanitizeUtmSource keeps the value as the link carried it).
//
// ChatGPT tags the links it shows with utm_source=chatgpt.com, and it is now a
// real acquisition channel: people arriving from it sign up readily but start a
// trial and pay at about half the rate of everyone else. They arrive having
// asked an assistant a question, not having chosen a product, so their 2-hour
// welcome note (scripts/send-verified-never-paid.mts) leads with free ways to
// get value before it mentions the trial. This module only answers "was this an
// assistant, and which one", so the note can say so.
//
// PURE, with no imports: the send script and the tests load it directly.

const ASSISTANTS: ReadonlyArray<{ name: string; sources: readonly string[] }> = [
  { name: 'ChatGPT', sources: ['chatgpt.com', 'chatgpt', 'chat.openai.com', 'openai', 'openai.com'] },
  { name: 'Perplexity', sources: ['perplexity', 'perplexity.ai', 'www.perplexity.ai'] },
  { name: 'Copilot', sources: ['copilot', 'copilot.com', 'copilot.microsoft.com'] },
  { name: 'Gemini', sources: ['gemini', 'gemini.google.com'] },
  { name: 'Claude', sources: ['claude', 'claude.ai'] },
];

/** "ChatGPT" for a sign-up whose first touch was ChatGPT, or null for anything else. */
export function aiAssistantName(source: string | null | undefined): string | null {
  if (typeof source !== 'string') return null;
  const key = source.trim().toLowerCase();
  if (!key) return null;
  return ASSISTANTS.find((a) => a.sources.includes(key))?.name ?? null;
}
