// Does a member who left need a reply from the founder by hand?
//
// Every leaving member gets an automatic email in the founder's voice that asks
// the one question their reason calls for (CANCEL_REASON_QUESTIONS in
// core/mailer.ts): the cancellation email, or the refund confirmation for a
// money-back refund. So the founder writes by hand only when the member typed
// something, which a person has to read. The operator alerts (the cancellation
// alert and the money-back alert) say which, in the subject and in the body.
//
// "No reply needed" is said only on evidence that the automatic email went out.
// Without it, the alert says so rather than assume.
//
// Pure, so the matrix is tested without a database (tests/replyTriage.test.ts).

// What each reason's automatic email asks, in a few words.
const ASKED_ABOUT: Record<string, string> = {
  too_expensive: 'what ZeroGEX would need to cost',
  missing_features: 'what was missing',
  switched_service: 'what they switched to',
  unused: 'whether it was timing or fit',
  customer_service: 'what went wrong with support',
  too_complex: 'which part felt like too much',
  low_quality: 'what fell short',
  other: 'what their "Other" reason was',
};

export type ReplyTriage = {
  // They typed something: a person should read it.
  readIt: boolean;
  // Their automatic email already asked, and they typed nothing.
  noReplyNeeded: boolean;
  // The alert's one-line verdict.
  note: string;
};

export function replyTriage(input: {
  comment: string | null;
  feedback: string | null;
  // Whether the automatic email reached them. False also covers "not known".
  memberAsked: boolean;
  // Which automatic email: the cancellation email or the refund confirmation.
  emailName: 'cancellation' | 'refund';
}): ReplyTriage {
  if (input.comment?.trim()) {
    return {
      readIt: true,
      noReplyNeeded: false,
      note: 'They wrote something. Read it, and reply from your own inbox if it needs a person.',
    };
  }
  if (input.memberAsked) {
    const feedback = input.feedback && input.feedback !== 'none' ? input.feedback : null;
    const about = feedback ? (ASKED_ABOUT[feedback] ?? 'why they left') : 'why they left';
    return {
      readIt: false,
      noReplyNeeded: true,
      note: `No reply needed: their ${input.emailName} email already asked them ${about}. If they answer, it comes to your inbox.`,
    };
  }
  return {
    readIt: false,
    noReplyNeeded: false,
    note: `No record that their ${input.emailName} email went out, so they may not have been asked why. A one-line note would ask.`,
  };
}

// The tag an alert's subject carries, so the inbox shows which ones need you.
export const NO_REPLY_NEEDED_TAG = ' · no reply needed';
export const THEY_WROTE_PREFIX = 'they wrote: ';
