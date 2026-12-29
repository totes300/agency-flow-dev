"use client"

import { useId } from "react"
import { mergeAttributes, Node } from "@tiptap/core"
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react"
import { Trash2Icon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fieldLabel } from "@/convex/workflows/model"
import { cn } from "@/lib/utils"
import { fieldToken, type FieldNode } from "@/lib/workflows/text"

/** A field in a text (`{{title}}`): one chip with its name that moves and goes as one letter. */
export const FieldChip = Node.create({
  name: "field",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ key: { default: "" }, whenEmpty: { default: "" } }),
  parseHTML: () => [
    {
      tag: "span[data-field]",
      getAttrs: (element) => ({ key: element.dataset.field, whenEmpty: element.dataset.whenEmpty ?? "" }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-field": node.attrs.key, "data-when-empty": node.attrs.whenEmpty })],
  renderText: ({ node }) => fieldToken(node.attrs.key, node.attrs.whenEmpty),
  addNodeView: () => ReactNodeViewRenderer(FieldChipView, { as: "span" }),
})

function FieldChipView({ editor, node, selected, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const id = useId()
  const { definition } = useEditorContext()
  const { key, whenEmpty } = node.attrs as FieldNode["attrs"]
  const label = fieldLabel(key, definition)
  const remove = () => {
    deleteNode()
    editor.commands.focus()
  }
  return (
    <NodeViewWrapper as="span">
      <Popover>
        <PopoverTrigger
          className={cn(
            "tint inline rounded-xs px-1.5 py-0.5 text-xs whitespace-nowrap focus-ring",
            label ? "tint-info" : "tint-destructive",
            selected && "ring-2 ring-ring",
          )}
        >
          {label ?? "Missing field"}
        </PopoverTrigger>
        <PopoverContent align="start">
          <Field>
            <FieldLabel htmlFor={id}>Write this when it is empty</FieldLabel>
            <Input id={id} inputSize="sm" placeholder="For example: not set yet" value={whenEmpty} onChange={(event) => updateAttributes({ whenEmpty: event.target.value.replace(/[{}|]/g, "") })} />
          </Field>
          <Button variant="quiet-destructive" size="sm" className="self-start" onClick={remove}>
            <Trash2Icon data-icon="inline-start" />
            Remove the field
          </Button>
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  )
}
