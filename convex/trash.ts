import { v } from "convex/values";
import { query } from "./_generated/server";
import { trashedPages } from "./docs/trash";
import { getAuthContext } from "./lib/auth";
import { trashedTasks } from "./tasks/trash";

const ROWS_MAX = 500;
/** Looked through for what the caller may bring back, and for a name. */
const SCAN_MAX = 5000;

/** What the caller may bring back, last deleted first. `find`: only with this in the name. */
export const list = query({
  args: { find: v.string(), limit: v.number() },
  handler: async (ctx, { find, limit }) => {
    const auth = await getAuthContext(ctx);
    const max = Math.min(Math.max(Math.floor(limit), 1), ROWS_MAX);
    const words = find.trim().toLowerCase();
    const rows = [...(await trashedPages(ctx, auth, words, max + 1, SCAN_MAX)), ...(await trashedTasks(ctx, auth, words, max + 1, SCAN_MAX))];
    return { rows: rows.sort((a, b) => b.deletedAt - a.deletedAt).slice(0, max), more: rows.length > max };
  },
});
