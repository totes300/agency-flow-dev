/** Display order of a billing period's entries. Pure: safe on the server and the client. */

type CloseRowOrder = { _id: string; date: string; skipped: boolean };

/**
 * In-scope rows first, oldest first (a period reads like the story of the
 * month); skipped rows last; `_id` breaks ties.
 */
export function compareCloseRows(a: CloseRowOrder, b: CloseRowOrder): number {
  if (a.skipped !== b.skipped) return a.skipped ? 1 : -1;
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a._id < b._id ? -1 : a._id > b._id ? 1 : 0;
}

