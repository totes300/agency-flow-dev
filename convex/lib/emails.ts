/** A plain mailbox@domain.tld shape (one `@`, a dot in the domain, no spaces or control characters). */
const EMAIL_SHAPE = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;

/** Whether a trimmed text looks like one e-mail address. The one check for invitations and contacts. */
export function isEmailAddress(email: string): boolean {
  return EMAIL_SHAPE.test(email);
}
