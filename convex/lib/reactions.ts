import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";

/** Reactions of a comment, on a task or on a page: the same rules and the same shape for the app. */

export type ReactionGroup = { emoji: string; count: number; userNames: string[]; hasReacted: boolean };

/** Covers flags and ZWJ sequences. */
const EMOJI_MAX = 16;

export function assertEmoji(emoji: string): void {
  if (!emoji || emoji.length > EMOJI_MAX) throw new ConvexError("Invalid emoji");
}

/** One group per emoji, in the order they were first used. */
export function groupReactions(
  reactions: readonly { emoji: string; userId: Id<"users"> }[],
  me: Id<"users">,
  nameOf: (id: Id<"users">) => string,
): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup>();
  for (const { emoji, userId } of reactions) {
    const group = groups.get(emoji) ?? { emoji, count: 0, userNames: [], hasReacted: false };
    group.count += 1;
    group.userNames.push(nameOf(userId));
    if (userId === me) group.hasReacted = true;
    groups.set(emoji, group);
  }
  return [...groups.values()];
}
