"use client"

import { useState, type FormEvent } from "react"
import { useEditorState, type Editor } from "@tiptap/react"
import { BubbleMenu } from "@tiptap/react/menus"
import { NodeSelection } from "@tiptap/pm/state"
import { BoldIcon, ChevronDownIcon, CircleDotIcon, ItalicIcon, LinkIcon, MessageSquareIcon, StrikethroughIcon, UnderlineIcon } from "lucide-react"
import { ToolbarButton } from "@/components/toolbar-button"
import * as actions from "@/components/docs/editor/actions"
import * as blocks from "@/components/docs/editor/blocks"
import { keyLabel } from "@/components/docs/editor/keys"
import { LINE } from "@/components/docs/editor/slash-items"
import { useDocEditorSlots } from "@/components/docs/editor/slots"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Option } from "@/components/ui/option"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const MARKS = [
  { name: "bold", label: "Bold", keys: "Mod-B", icon: BoldIcon },
  { name: "italic", label: "Italic", keys: "Mod-I", icon: ItalicIcon },
  { name: "underline", label: "Underline", keys: "Mod-U", icon: UnderlineIcon },
  { name: "strike", label: "Strikethrough", keys: "Mod-Shift-S", icon: StrikethroughIcon },
] as const

const KEEP_OPEN = { placement: "top-start", offset: 8, flip: { padding: 8 }, shift: { padding: 8 } } as const

const Divider = () => <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border-subtle" />

/** Over a selection: what the line is, how the words look, a link, a comment, a task. */
export function SelectionToolbar({ editor, linking, setLinking }: { editor: Editor; linking: boolean; setLinking: (on: boolean) => void }) {
  const slots = useDocEditorSlots()
  const [box, setBox] = useState<HTMLElement | null>(null)
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { doc, selection } = e.state
      const unit = selection.empty ? null : blocks.unitAt(doc, selection.from)
      return {
        marks: MARKS.map((mark) => e.isActive(mark.name)),
        link: e.isActive("link"),
        kind: unit ? blocks.kindOf(unit, doc) : null,
        inTable: blocks.inTable(doc, selection.from),
        tasks: selection.empty ? 0 : blocks.pickedCheckboxes(doc, selection.from, selection.to).length,
      }
    },
  })
  const line = now.kind && now.kind in LINE ? LINE[now.kind as blocks.LineKind].label : now.kind === "code" ? "Code" : now.kind === "quote" ? "Quote" : "Text"

  return (
    <BubbleMenu
      editor={editor}
      updateDelay={100}
      options={{ ...KEEP_OPEN, onHide: () => setLinking(false) }}
      className="z-40"
      shouldShow={({ view, state, element }) =>
        editor.isEditable &&
        !state.selection.empty &&
        !(state.selection instanceof NodeSelection) &&
        !state.selection.$from.parent.type.spec.code &&
        (view.hasFocus() || element.contains(document.activeElement))
      }
    >
      <div ref={setBox} className="relative">
        <div role="toolbar" aria-label="Selected text" className="flex max-w-[calc(100vw-1rem)] items-center gap-0.5 overflow-x-auto rounded-lg bg-popover p-1 surface-float">
          {linking ? (
            <LinkForm key={String(linking)} editor={editor} close={() => setLinking(false)} />
          ) : (
            <>
              {now.inTable ? null : (
                <>
                  <TurnInto editor={editor} line={line} kind={now.kind} container={box} />
                  <Divider />
                </>
              )}
              {MARKS.map(({ name, label, keys, icon: Icon }, i) => (
                <ToolbarButton
                  key={name}
                  active={now.marks[i]}
                  aria-label={label}
                  title={`${label} (${keyLabel(keys)})`}
                  onClick={() => editor.chain().focus().toggleMark(name).run()}
                >
                  <Icon className="size-3.5" aria-hidden />
                </ToolbarButton>
              ))}
              <ToolbarButton active={now.link} aria-label="Link" title={`Link (${keyLabel("Mod-K")})`} onClick={() => setLinking(true)}>
                <LinkIcon className="size-3.5" aria-hidden />
              </ToolbarButton>
              {slots.onComment || slots.createTask ? <Divider /> : null}
              {slots.onComment ? (
                <Button type="button" variant="quiet" size="sm" title={keyLabel("Mod-Shift-M")} onClick={() => actions.commentOnSelection(editor, slots)}>
                  <MessageSquareIcon aria-hidden />
                  {/* On a phone the whole bar fits without the words. */}
                  <span className="max-sm:sr-only">Comment</span>
                </Button>
              ) : null}
              {slots.createTask ? (
                <Button type="button" variant="quiet" size="sm" title={keyLabel("Mod-Shift-O")} onClick={() => actions.createTaskFromSelection(editor, slots)}>
                  <CircleDotIcon aria-hidden />
                  <span className="max-sm:sr-only">{now.tasks > 1 ? `Create ${now.tasks} tasks` : "Create task"}</span>
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </BubbleMenu>
  )
}

function TurnInto({ editor, line, kind, container }: { editor: Editor; line: string; kind: string | null; container: HTMLElement | null }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="quiet" size="sm" aria-label={`Turn into, now ${line}`}>
          {line}
          <ChevronDownIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" container={container} className="w-48 gap-0 p-1" onCloseAutoFocus={(event) => event.preventDefault()}>
        {blocks.LINE_KINDS.map((to) => {
          const { icon: Icon, label } = LINE[to]
          return (
            <Option
              key={to}
              selected={to === kind}
              onClick={() => {
                setOpen(false)
                actions.turnSelectionInto(editor, to)
              }}
            >
              <Icon aria-hidden />
              {label}
            </Option>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}

/** "example.com" is a link too. Only web and mail addresses, never a script. */
export function hrefFrom(text: string): string | null {
  const address = text.trim()
  if (/^(https?:\/\/|mailto:)\S+$/i.test(address)) return address
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(address)) return `mailto:${address}`
  return /^[^\s:/?#@]+\.[^\s:/?#@]{2,}(?::\d+)?(?:[/?#]\S*)?$/.test(address) ? `https://${address}` : null
}

function LinkForm({ editor, close }: { editor: Editor; close: () => void }) {
  const [now] = useState(() => String(editor.getAttributes("link").href ?? ""))
  const [value, setValue] = useState(now)
  const [invalid, setInvalid] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const href = hrefFrom(value)
    if (!href) return setInvalid(true)
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run()
    close()
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 items-center gap-1">
      <Input
        autoFocus
        inputSize="sm"
        className="w-56 min-w-0"
        aria-label="Web address"
        aria-invalid={invalid}
        placeholder="Paste a web address"
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          setInvalid(false)
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          close()
          editor.view.focus()
        }}
      />
      <Button type="submit" variant="quiet" size="sm">
        Save
      </Button>
      {now ? (
        <Button
          type="button"
          variant="quiet"
          size="sm"
          onClick={() => {
            editor.chain().focus().extendMarkRange("link").unsetLink().run()
            close()
          }}
        >
          Remove
        </Button>
      ) : null}
    </form>
  )
}
