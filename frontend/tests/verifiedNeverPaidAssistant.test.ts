// The 2-hour welcome note's edition for sign-ups who arrived from an AI
// assistant: who counts as one, and what their note says that the usual one
// does not. They sign up readily but pay at half the usual rate, so their note
// leads with free ways in and keeps the trial for last.

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_APP_URL = 'https://zerogex.io';

const { aiAssistantName } = await import('../core/aiAssistantSource.ts');
const { renderVerifiedNeverPaidEmail } = await import('../core/mailer.ts');

const UNSUB = 'https://zerogex.io/unsubscribe?u=usr_1&t=tok';
const JOIN = 'https://zerogex.io/levels-email/join?u=usr_1&t=tok';

test('ChatGPT and the other assistants are recognized by their source tag', () => {
  assert.equal(aiAssistantName('chatgpt.com'), 'ChatGPT');
  assert.equal(aiAssistantName('ChatGPT.com '), 'ChatGPT');
  assert.equal(aiAssistantName('perplexity'), 'Perplexity');
  assert.equal(aiAssistantName('copilot.com'), 'Copilot');
  assert.equal(aiAssistantName('claude.ai'), 'Claude');
  for (const other of ['google', 'x', 'reddit', '', null, undefined]) {
    assert.equal(aiAssistantName(other), null, String(other));
  }
});

test('the assistant edition leads with the free levels, the daily email and the connector', () => {
  const e = renderVerifiedNeverPaidEmail({ unsubUrl: UNSUB, aiAssistant: { name: 'ChatGPT', joinUrl: JOIN } });
  assert.equal(e.subject, 'Quick note from Michael at ZeroGEX');
  assert.match(e.text, /Looks like ChatGPT pointed you our way/);
  const levels = e.text.indexOf('https://zerogex.io/spx-gamma-levels');
  const join = e.text.indexOf(JOIN);
  const connector = e.text.indexOf('https://zerogex.io/education/gamma-levels-in-claude');
  const trial = e.text.indexOf('7-day free trial');
  assert.ok(levels > 0 && join > levels && connector > join && trial > connector, 'free ways first, trial last');
  assert.match(e.text, /The levels inside ChatGPT/);
  assert.ok(e.html.includes(JOIN.replace(/&/g, '&amp;')));
  assert.match(e.html, /Unsubscribe from emails like this/);
});

test('without a join link the steps renumber and the daily email is not offered', () => {
  const e = renderVerifiedNeverPaidEmail({ unsubUrl: UNSUB, aiAssistant: { name: 'ChatGPT', joinUrl: null } });
  assert.doesNotMatch(e.text, /inbox before every open/);
  assert.match(e.text, /\n2\. The levels inside ChatGPT/);
  assert.doesNotMatch(e.text, /\n3\./);
});

test('an assistant without connectors is pointed at the two that have them', () => {
  const e = renderVerifiedNeverPaidEmail({ unsubUrl: UNSUB, aiAssistant: { name: 'Perplexity', joinUrl: null } });
  assert.match(e.text, /Looks like Perplexity pointed you our way/);
  assert.match(e.text, /The levels inside ChatGPT or Claude/);
});

test('everyone else still gets the usual note, word for word', () => {
  const e = renderVerifiedNeverPaidEmail({ unsubUrl: UNSUB });
  assert.match(e.text, /I noticed you signed up for an account but haven't tried the full product yet/);
  assert.doesNotMatch(e.text, /pointed you our way/);
  assert.match(e.html, /Choose your plan/);
  const noCard = renderVerifiedNeverPaidEmail({ unsubUrl: UNSUB, noCardTrial: true });
  assert.match(noCard.text, /with no card at all/);
});
