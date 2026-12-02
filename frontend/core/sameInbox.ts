// The accounts on the same inbox as an address, from a list already in hand.
//
// `make diagnose-user` looks a member up by the address they wrote in from, and
// used to compare it exactly. Sign-in does not: core/mailboxKey.ts folds the
// spellings of one Gmail inbox (dots, a +tag, googlemail.com), so
// s.affav+zgx@gmail.com, saffav@gmail.com and saffav@googlemail.com are one
// inbox, and sign-in and registration treat them as one account. A member who
// wrote in from another spelling than the one they signed up with got "No user
// found", which reads like "never registered" and can lead to the wrong answer,
// such as a first-time-only promotion code for someone who has paid before.
//
// The comparison is mailboxKey itself, not a copy of its rule, so the two
// cannot drift apart. One match is the member's account. Several are duplicates
// made before sign-in matched across spellings (`make gmail-duplicates` lists
// them all), and this does not choose between them: the caller lists them.
//
// Not findAccountForSignIn (core/mailboxKey.ts). That one reads the database,
// sees only live accounts, and returns nothing at all for several, which is
// right for signing someone in and wrong for explaining an account to support.

import { mailboxKey } from './mailboxKey.ts';

export type SameInbox<T> =
  | { kind: 'none' }
  | { kind: 'one'; account: T }
  | { kind: 'several'; accounts: T[] };

/**
 * The accounts among `accounts` whose address is the same inbox as `email`,
 * under any spelling, this one included. Several come back in the order given.
 */
export function findSameInbox<T extends { email: string }>(email: string, accounts: readonly T[]): SameInbox<T> {
  const inbox = mailboxKey(email);
  const matches = accounts.filter((account) => mailboxKey(account.email) === inbox);
  if (matches.length === 0) return { kind: 'none' };
  if (matches.length === 1) return { kind: 'one', account: matches[0] };
  return { kind: 'several', accounts: matches };
}
