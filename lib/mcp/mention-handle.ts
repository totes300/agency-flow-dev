/**
 * How a mention is written in the markdown agents read and send:
 * `@ada@x.test` or `@agent:<id>`, and `@<ada@x.test>` or `@<agent:<id>>` where
 * the words around it would run into it, as with an ending ("@Botnak" is
 * `@<agent:<id>>nak`). The reader (markdown-tiptap.ts) takes both; the writer
 * (tiptap-markdown.ts) uses the brackets only when it has to. Pure.
 */

/** A coworker agent, by the id fetch("workspace") gives; it has no email. */
const AGENT = "agent:[A-Za-z0-9]{20,64}";
const EMAIL = "[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\\.[A-Za-z]{2,24}";
const AGENT_AT = new RegExp(`^${AGENT}(?![A-Za-z0-9])`);
const EMAIL_AT = new RegExp(`^${EMAIL}`);
const BRACKETED_AT = new RegExp(`^<(${AGENT}|${EMAIL})>`);
/** The longest mention that is read. */
const MAX = 360;

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** The mention at the `@` at `at`: its handle (an email in lower case), and how long it is with its `@`. */
export function readMention(text: string, at: number): { handle: string; length: number } | null {
  const after = text.slice(at + 1, at + MAX);
  // The brackets say where it starts and ends, so a word may touch it on both sides.
  const bracketed = BRACKETED_AT.exec(after);
  if (bracketed) return { handle: normal(bracketed[1]), length: bracketed[0].length + 1 };
  if (isWordChar(text[at - 1]) || text[at - 1] === "@") return null;
  const plain = AGENT_AT.exec(after) ?? EMAIL_AT.exec(after);
  return plain && { handle: normal(plain[0]), length: plain[0].length + 1 };
}

const normal = (handle: string) => (handle.startsWith("agent:") ? handle : handle.toLowerCase());

/**
 * The known handle that letters were written onto ("bob@x.testnak" for
 * "bob@x.test"), when `handle` is not one itself: a mention that was meant and
 * would be lost. More of an address after it (".hu") makes it another address.
 */
export function runInto(handle: string, known: Iterable<string>): string | null {
  let found: string | null = null;
  for (const each of known) {
    const rest = handle.startsWith(each) ? handle.slice(each.length) : "";
    if ((each.startsWith("agent:") ? /^[A-Za-z0-9]+$/ : /^[a-z]+$/).test(rest) && each.length > (found?.length ?? 0)) found = each;
  }
  return found;
}

/** The mention of `handle` between what is written before and after it. */
export function writeMention(handle: string, before: string, after: string): string {
  const plain = `@${handle}`;
  // Before it, also what could be the start of an email that goes on in it ("a.@b.hu@x.test").
  const touches = /[\p{L}\p{N}._%+@-]$/u.test(before);
  const read = touches ? null : readMention(plain + after.slice(0, MAX), 0);
  if (read?.length === plain.length) return plain;
  const bracketed = `@<${handle}>`;
  // An address the reader does not know in either form stays as it is.
  return readMention(bracketed, 0) ? bracketed : plain;
}
