import type { MutationCtx } from "../../_generated/server";

/** A query chain's consuming methods: each is one index range in Convex. */
const TERMINALS = new Set<string | symbol>(["collect", "take", "first", "unique", "paginate", Symbol.asyncIterator]);

/**
 * `ctx` with its `db` wrapped so `ranges()` tells how many index ranges the
 * code under test read: one per `get` (a point read is a range of one row)
 * and one per terminal of a `query(...)` chain. Writes are not ranges.
 */
export function countingCtx(ctx: MutationCtx): { ctx: MutationCtx; ranges: () => number; rangesOf: (table: string) => number } {
  let ranges = 0;
  const byTable = new Map<string, number>();
  const wrapChain = (chain: object, table: string): object =>
    new Proxy(chain, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        if (TERMINALS.has(prop)) {
          return (...args: unknown[]) => {
            ranges += 1;
            byTable.set(table, (byTable.get(table) ?? 0) + 1);
            return value.apply(target, args);
          };
        }
        // withIndex / withSearchIndex / order / filter / fullTableScan: still the same chain.
        return (...args: unknown[]) => {
          const next = value.apply(target, args);
          return next !== null && typeof next === "object" ? wrapChain(next, table) : next;
        };
      },
    });
  const db = new Proxy(ctx.db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "get") {
        return (...args: unknown[]) => {
          ranges += 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      if (prop === "query") {
        return (...args: unknown[]) => wrapChain((value as (...a: unknown[]) => object).apply(target, args), String(args[0]));
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ctx: { ...ctx, db } as MutationCtx, ranges: () => ranges, rangesOf: (table) => byTable.get(table) ?? 0 };
}
