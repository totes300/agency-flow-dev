import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { isImageType } from "../../../lib/attachment";
import { inQuotes } from "../../../lib/plain-line";
import { pictureNames, type MailPicture } from "./content";
import { ID_SHOWN } from "./identity";
import { mailsOfTask, messageBy, textOf } from "./read";

/**
 * The pictures of an email. A mailbox gives an agent only the words, with
 * "[image: image.png]" where a picture stood, so a picture comes in later: as a
 * file of a task, by attach_file, which says which email it is of. Nobody
 * guesses that here. It is then part of the email, for whoever may read that,
 * and stays a file of its task, which deletes it.
 */

/** Files read for one email: the same one may come from every task made from it. */
const FILES_MAX = 100;

/** What a file says of the email it is a picture of. `inText`: in the place of which mark, from 1; absent: under the words. */
export type PictureOf = Required<Pick<Doc<"attachments">, "messageId">> & Pick<Doc<"attachments">, "inText">;

/** The pictures of an email, each file once, in the order they came. The caller's access to the email is checked by who asks. */
export async function picturesOf(ctx: QueryCtx, messageId: Id<"docMessages">): Promise<MailPicture[]> {
  const rows = await ctx.db.query("attachments").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).take(FILES_MAX);
  // Of two that are one file, the one with a place in the words is shown.
  rows.sort((a, b) => Number(a.inText === undefined) - Number(b.inText === undefined));
  const files = await Promise.all(
    rows.filter(({ mimeType }) => isImageType(mimeType)).map(async ({ fileId, fileName, inText }) => ({
      picture: { url: await ctx.storage.getUrl(fileId), name: fileName, inText },
      bytes: (await ctx.db.system.get("_storage", fileId))?.sha256,
    })),
  );
  const seen = new Set<string>();
  const pictures: MailPicture[] = [];
  for (const { picture: { url, ...picture }, bytes } of files) {
    if (!url || !bytes || seen.has(bytes)) continue;
    seen.add(bytes);
    pictures.push({ url, ...picture });
  }
  return pictures;
}

/**
 * The email of this task an agent says a picture is of, and its place there.
 * With marks in the words the agent must say which one it is (0: none of
 * them), or the email would show a picture and say that it is missing.
 */
export async function pictureOf(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">, mimeType: string, { email, inText }: { email: string; inText?: number }): Promise<{ of: PictureOf; mail: Doc<"docMessages"> }> {
  if (!isImageType(mimeType)) throw new ConvexError("email is for pictures, which show in it. Attach this file without email.");
  let mail: Doc<"docMessages"> | null = null;
  for (const { doc } of await mailsOfTask(ctx, auth, task)) mail ??= await messageBy(ctx, doc._id, email);
  if (!mail) throw new ConvexError(`No email of this task has the id ${inQuotes(email, ID_SHOWN)}. Use the id the email has in the mailbox, or save the email first (save_emails).`);

  const names = pictureNames(await textOf(ctx, mail._id));
  const isPlaced = inText !== undefined && inText > 0;
  if (names.length === 0 ? isPlaced : inText === undefined || inText > names.length) {
    throw new ConvexError(
      names.length === 0
        ? "That email has no [image: …] in its words. Leave inText out: the picture shows under them."
        : `That email has pictures in its words: ${names.map((name, i) => `${i + 1} ${inQuotes(name, ID_SHOWN)}`).join(", ")}. Say with inText which one this is, or 0 if it is none of them.`,
    );
  }
  return { of: { messageId: mail._id, ...(isPlaced ? { inText } : {}) }, mail };
}

/** The email is being deleted for good: its pictures stay with their task, as files of it. */
export async function letPicturesGo(ctx: MutationCtx, messageId: Id<"docMessages">): Promise<void> {
  const files = await ctx.db.query("attachments").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).collect();
  for (const { _id } of files) await ctx.db.patch(_id, { messageId: undefined, inText: undefined });
}

/**
 * The task's own copy of a picture that comes in again, now of this email and
 * in this place; the new copy goes. So an agent that goes through a thread a
 * second time leaves one file on the task, also where the first had no email.
 */
export async function keepOneCopy(ctx: MutationCtx, taskId: Id<"tasks">, fileId: Id<"_storage">, { messageId, inText }: PictureOf): Promise<Doc<"attachments"> | null> {
  const bytes = async (id: Id<"_storage">) => (await ctx.db.system.get("_storage", id))?.sha256;
  const sent = await bytes(fileId);
  const files = ctx.db.query("attachments").withIndex("by_task", (q) => q.eq("taskId", taskId));
  for (const file of await files.take(FILES_MAX)) {
    if ((file.messageId ?? messageId) !== messageId || file.fileId === fileId || (await bytes(file.fileId)) !== sent) continue;
    await ctx.db.patch(file._id, { messageId, inText });
    await ctx.storage.delete(fileId);
    return file;
  }
  return null;
}
