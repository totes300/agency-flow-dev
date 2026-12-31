/** Short texts as people see them. Pure and dependency-free: Convex imports it. */

/** Marks nobody sees that hide or turn round what is written (zero width, right to left). The joiners stay: emoji and some scripts need them. */
const UNSEEN = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** One line: no control or unseen characters, single spaces. "" when nothing would be seen. */
export function plainLine(value: string): string {
  const line = value.replace(UNSEEN, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  return /[^\s\u200C\u200D]/.test(line) ? line : "";
}

/** The first `max` characters, never half an emoji, which would show as "�". */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, /[\ud800-\udbff]/.test(text[max - 1] ?? "") ? max - 1 : max);
}

/** Words from outside (a subject, a title, a name, an id) inside a sentence of ours: one line, between quotes they cannot close. */
export const inQuotes = (text: string, max = 200): string => JSON.stringify(cutText(plainLine(text), max));

/** A piece cut out of a text, without the half of an emoji at its ends: Convex refuses to send one. */
export const wholeSigns = (piece: string): string => piece.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");

/** A web address in a text, without the mark that ends the sentence. */
export const LINK = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/;
