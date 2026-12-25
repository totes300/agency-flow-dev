import type { AnyExtension, Extensions } from "@tiptap/core"
import Placeholder from "@tiptap/extension-placeholder"
import { PortableTaskItem } from "@/components/tasks/portable-task-list"
import { docKeymap, type KeymapDeps } from "@/components/docs/editor/keymap"
import { nodeViews } from "@/components/docs/editor/node-views"
import { docPaste } from "@/components/docs/editor/paste"
import { docExtensions } from "@/lib/docs/schema"
import { Mention } from "@/lib/mention-node"

/**
 * The page's own set, with the editor's views. The schema stays the server's:
 * a test compares the two.
 */
function pageExtensions(): Extensions {
  const starterKit = docExtensions().find((extension) => extension.name === "starterKit")!
  const views = nodeViews.map((extension) =>
    extension.name === "taskItem"
      ? // Also reads the checkbox lists of other apps from the clipboard.
        extension.extend({ parseHTML: PortableTaskItem.config.parseHTML })
      : extension,
  )
  return docExtensions([
    starterKit.configure({
      // It would write into a page just because someone opened it.
      trailingNode: false,
      link: { openOnClick: true, autolink: true, linkOnPaste: true, protocols: ["http", "https", "mailto"] },
      dropcursor: { width: 3, color: false, class: "doc-drop-line" },
    } as never),
    // Our own `@` menu, so not the one that comes with it.
    Mention.extend({ addProseMirrorPlugins: () => [] }).configure({ HTMLAttributes: { class: "mention" } }),
    ...views,
  ])
}

export const contentExtensions = pageExtensions

export function editorExtensions({ placeholder, imagePrefix, more, ...keys }: KeymapDeps & { placeholder: string; imagePrefix: string; more: AnyExtension[] }): Extensions {
  return [...pageExtensions(), Placeholder.configure({ placeholder }), docKeymap(keys), docPaste(imagePrefix), ...more]
}
