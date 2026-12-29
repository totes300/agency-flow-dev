"use client"

import { useEffect, useId, useRef, useState } from "react"
import { PlusIcon } from "lucide-react"
import Placeholder from "@tiptap/extension-placeholder"
import { Node as ProseMirrorNode, Slice } from "@tiptap/pm/model"
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import type { Step } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { FieldChip } from "@/components/workflows/fields/field-node"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { useLatest } from "@/lib/hooks/use-latest"
import { SUBJECT_WORDS } from "@/lib/workflows/subjects"
import { cn } from "@/lib/utils"
import { docToText, fieldOptions, requestKey, textToDoc, type FieldNode, type FieldOption, type TextDoc } from "@/lib/workflows/text"

/** Lines, words and fields. No formatting: a message is plain text. */
const PLAIN_TEXT = StarterKit.configure({
  blockquote: false,
  bold: false,
  bulletList: false,
  code: false,
  codeBlock: false,
  hardBreak: false,
  heading: false,
  horizontalRule: false,
  italic: false,
  link: false,
  listItem: false,
  listKeymap: false,
  orderedList: false,
  strike: false,
  trailingNode: false,
  underline: false,
})

const PLACEHOLDER =
  "[&_.is-editor-empty]:before:pointer-events-none [&_.is-editor-empty]:before:float-left [&_.is-editor-empty]:before:h-0 [&_.is-editor-empty]:before:text-muted-foreground [&_.is-editor-empty]:before:content-[attr(data-placeholder)]"

const textOf = (editor: Editor) => docToText(editor.getJSON() as TextDoc)

/** A text of a step, with the fields it may use as chips. */
export function TextField({
  label,
  placeholder,
  value,
  onChange,
  description,
  step,
  isMultiline = false,
}: {
  label: string
  description?: string
  placeholder: string
  value: string
  onChange: (text: string) => void
  step: Step
  isMultiline?: boolean
}) {
  const labelId = useId()
  const latest = useLatest({ onChange })
  // Radix gives the focus back to the menu's button; after a pick it belongs in the text.
  const inserted = useRef(false)

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [PLAIN_TEXT, FieldChip, Placeholder.configure({ placeholder })],
    content: textToDoc(value) as JSONContent,
    coreExtensionOptions: { clipboardTextSerializer: { blockSeparator: "\n" } },
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-labelledby": labelId,
        "aria-multiline": String(isMultiline),
        class: cn(PLACEHOLDER, "px-3 py-2 text-base leading-relaxed break-words whitespace-pre-wrap outline-none md:text-sm", isMultiline && "min-h-24"),
      },
      handleKeyDown: (_, event) => !isMultiline && event.key === "Enter",
      // Pasted text keeps its empty lines, and its fields become chips.
      clipboardTextParser: (text, _context, _plain, view) => {
        const lines = text.replace(/\r\n?/g, "\n")
        const doc = ProseMirrorNode.fromJSON(view.state.schema, textToDoc(isMultiline ? lines : lines.replace(/\n+/g, " ")))
        return new Slice(doc.content, 1, 1)
      },
    },
    onUpdate: ({ editor }) => latest.current.onChange(textOf(editor)),
  })

  // Undo and redo change the text from outside.
  useEffect(() => {
    if (editor && textOf(editor) !== value) editor.commands.setContent(textToDoc(value) as JSONContent, { emitUpdate: false })
  }, [editor, value])

  const insert = (key: string) => {
    inserted.current = true
    editor?.chain().focus().insertContent({ type: "field", attrs: { key, whenEmpty: "" } } satisfies FieldNode).run()
  }

  return (
    <Field>
      <FieldLabel id={labelId} onClick={() => editor?.commands.focus()}>
        {label}
      </FieldLabel>
      <div className="flex flex-col rounded-lg border border-input bg-card transition-colors focus-within:border-ring">
        <EditorContent editor={editor} className={isMultiline ? "min-h-24" : "min-h-10"} />
        <InsertField
          step={step}
          label={label}
          onInsert={insert}
          onCancel={() => editor?.commands.focus()}
          onClosed={(event) => {
            if (!inserted.current) return
            inserted.current = false
            event.preventDefault()
            editor?.commands.focus()
          }}
        />
      </div>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  )
}

function InsertField({ step, label, onInsert, onCancel, onClosed }: { step: Step; label: string; onInsert: (key: string) => void; onCancel: () => void; onClosed: (event: Event) => void }) {
  const { definition, names, request, stepLabel } = useEditorContext()
  const { own, made } = fieldOptions(definition, step, request?.sample ?? [])
  const isRequest = names.kind === "request"
  const [isNaming, setIsNaming] = useState(false)
  const items = (options: readonly FieldOption[]) =>
    options.map((option) => (
      <DropdownMenuItem key={option.key} onSelect={() => onInsert(option.key)}>
        {option.label}
      </DropdownMenuItem>
    ))
  if (isNaming) {
    return (
      <NameField
        onDone={(key) => {
          setIsNaming(false)
          onInsert(key)
        }}
        onCancel={() => {
          setIsNaming(false)
          onCancel()
        }}
      />
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="quiet" size="xs" className="m-1 self-start" aria-label={`Insert a field into ${label.toLowerCase()}`}>
          <PlusIcon data-icon="inline-start" />
          Insert a field
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80" onCloseAutoFocus={onClosed}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{own.length > 0 ? `From the ${SUBJECT_WORDS[names.kind]} that starts it` : isRequest ? "No request yet, so no fields to pick" : "Choose what starts it first"}</DropdownMenuLabel>
          {items(own)}
          {isRequest ? <DropdownMenuItem onSelect={() => setIsNaming(true)}>Write its name…</DropdownMenuItem> : null}
        </DropdownMenuGroup>
        {made.map(({ step: before, options }) => (
          <DropdownMenuGroup key={before.id}>
            <DropdownMenuLabel>From “{stepLabel(before.type)}”</DropdownMenuLabel>
            {items(options)}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A field of the request that the last one did not have. */
function NameField({ onDone, onCancel }: { onDone: (key: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("")
  const key = requestKey(name)
  return (
    <div
      className="flex items-center gap-1 p-1"
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          if (key) onDone(key)
        } else if (event.key === "Escape") {
          event.preventDefault()
          onCancel()
        }
      }}
    >
      <Input inputSize="sm" autoFocus autoCapitalize="none" spellCheck={false} aria-label="Name of the field" placeholder="customer.name" value={name} onChange={(event) => setName(event.target.value)} />
      <Button size="sm" disabled={!key} onClick={() => key && onDone(key)}>
        Insert
      </Button>
      <Button variant="quiet" size="sm" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )
}
