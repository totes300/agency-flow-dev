/** The `/` menu: what it offers, in this order (docs/prd-docs.md §4, mockup scene 4). */
import type { Editor, Range } from "@tiptap/core"
import {
  CircleDotIcon,
  Columns2Icon,
  Heading1Icon,
  Heading2Icon,
  ImageIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  MessageSquareQuoteIcon,
  MinusIcon,
  TableIcon,
  TextIcon,
  type LucideIcon,
} from "lucide-react"
import type { LineKind } from "@/components/docs/editor/blocks"
import * as actions from "@/components/docs/editor/actions"
import type { DocEditorSlots } from "@/components/docs/editor/slots"

export type SlashContext = { slots: DocEditorSlots; pickImages: (editor: Editor, count: 1 | 2) => void }

export type SlashItem = {
  label: string
  /** What to type for the same thing. */
  hint?: string
  icon: LucideIcon
  run: (editor: Editor, context: SlashContext) => void
}

/** The names and icons of the kinds a line can be: also "Turn into" and the toolbar. */
export const LINE: Record<LineKind, { label: string; hint?: string; icon: LucideIcon }> = {
  checkbox: { label: "Checkbox", hint: "[]", icon: ListChecksIcon },
  text: { label: "Text", icon: TextIcon },
  heading: { label: "Heading", hint: "#", icon: Heading1Icon },
  smallHeading: { label: "Small heading", hint: "##", icon: Heading2Icon },
  bulletList: { label: "Bullet list", hint: "-", icon: ListIcon },
  orderedList: { label: "Numbered list", hint: "1.", icon: ListOrderedIcon },
  callout: { label: "Callout", hint: '"', icon: MessageSquareQuoteIcon },
}

const line = (kind: LineKind): SlashItem => ({ ...LINE[kind], run: (editor) => void actions.turnSelectionInto(editor, kind) })

const TASK: SlashItem = { label: "Task", icon: CircleDotIcon, run: (editor, { slots }) => void actions.createTaskFromSelection(editor, slots) }

const ITEMS: readonly SlashItem[] = [
  line("checkbox"),
  TASK,
  line("text"),
  line("heading"),
  line("smallHeading"),
  line("bulletList"),
  line("orderedList"),
  { label: "Table", icon: TableIcon, run: (editor) => void actions.insertTable(editor) },
  { label: "Image", icon: ImageIcon, run: (editor, { pickImages }) => pickImages(editor, 1) },
  { label: "Two images", icon: Columns2Icon, run: (editor, { pickImages }) => pickImages(editor, 2) },
  line("callout"),
  { label: "Divider", hint: "---", icon: MinusIcon, run: (editor) => void actions.insertDivider(editor) },
]

export function slashItems(query: string, where: { inTable: boolean; canCreateTask: boolean }): SlashItem[] {
  const words = query.trim().toLowerCase()
  return ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(words) &&
      (item !== TASK || where.canCreateTask) &&
      (!where.inTable || item === TASK || item.label === LINE.checkbox.label),
  )
}

export function runSlashItem(editor: Editor, range: Range, item: SlashItem, context: SlashContext): void {
  editor.chain().focus().deleteRange(range).run()
  item.run(editor, context)
}
