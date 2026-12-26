import TiptapMention from "@tiptap/extension-mention";

/**
 * The mention of every editor and of the server's schema: Tiptap's own, plus
 * `quiet` (lib/mention-marks.ts). It is never written to HTML and always set
 * when a mention is read from it, so nothing on the clipboard can pass for a
 * mention somebody typed. The same for Tiptap's own markdown for a mention,
 * `[@ id="…"]`, which the task editor reads from pasted text. Undo and dragging
 * keep the node as it is.
 */
export const Mention = TiptapMention.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      quiet: { default: null as true | null, validate: "boolean|null", parseHTML: () => true, renderHTML: () => ({}) },
    };
  },
  parseMarkdown: (token, helpers) => helpers.createNode("mention", { ...token.attributes, quiet: true }),
});
