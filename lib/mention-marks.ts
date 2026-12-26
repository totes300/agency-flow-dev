/**
 * Which mentions a person typed. A mention node with `quiet: true` was not:
 * it came over MCP, or out of the clipboard, where nobody can tell it from one
 * in a copied email (lib/mention-node.ts). Only the others wake a coworker agent
 * from text (convex/agents/wake.ts). Mentions stored before the mark existed
 * have none and count as typed; standing still they wake nobody.
 *
 * Pure: Convex and the editors import it.
 */

type Json = { type?: unknown; attrs?: Record<string, unknown> | null; content?: unknown };

function walk(node: unknown, visit: (id: string, quiet: boolean) => void): void {
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visit));
  if (!node || typeof node !== "object") return;
  const { type, attrs, content } = node as Json;
  if (type === "mention" && typeof attrs?.id === "string" && attrs.id) visit(attrs.id, attrs.quiet === true);
  walk(content, visit);
}

/** How often each id is mentioned by a typed mention. */
export function typedMentions(content: unknown): Map<string, number> {
  const counts = new Map<string, number>();
  walk(content, (id, quiet) => {
    if (!quiet) counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  return counts;
}

/**
 * `next`, written over MCP, with its mentions marked. The first ones of an id
 * stay what they were in `stored`; those it has more are new, so quiet: there
 * are never more typed mentions than before.
 */
export function markMentions<T>(next: T, stored?: unknown): T {
  const known = new Map<string, boolean[]>();
  walk(stored, (id, quiet) => known.set(id, [...(known.get(id) ?? []), quiet]));
  const mark = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(mark);
    if (!node || typeof node !== "object") return node;
    const { type, attrs, content } = node as Json;
    if (type === "mention" && typeof attrs?.id === "string") {
      const { quiet: _quiet, ...rest } = attrs;
      void _quiet;
      return { ...node, attrs: (known.get(attrs.id)?.shift() ?? true) ? { ...rest, quiet: true } : rest };
    }
    return content === undefined ? node : { ...node, content: mark(content) };
  };
  return mark(next) as T;
}
