"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { Plugin } from "@tiptap/pm/state"
import { insertTypedChip } from "@/components/docs/editor/keymap"
import { mentionMatches } from "@/components/tasks/mention-list"
import { Mention } from "@/lib/mention-node"
import { SuggestionDropdown } from "@/components/tasks/suggestion-dropdown"
import { Tag } from "@/components/ui/tag"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import type { SuggestionKeyDownProps } from "@tiptap/suggestion"

type MentionItem = { id: string; label: string; role: "admin" | "member"; isAgent: boolean }

/** Wide enough for a name with its hint, and never wider than a phone. */
const MENU_WIDTH = 360

const namedPeople = (items: readonly MentionItem[]) => items.map((item) => ({ _id: item.id, name: item.label, isAgent: item.isAgent }))

interface MentionSuggestionState {
  items: MentionItem[]
  command: (item: MentionItem) => void
  clientRect: (() => DOMRect | null) | null | undefined
}

/**
 * Tiptap @mention wiring. Pass `taskAssigneeIds` (current task context) to
 * show the no-access hint next to members who can't see the task — they
 * remain selectable; the composer's pre-submit guard handles granting access.
 *
 * The hint is computed at dropdown render time from the closure, and the
 * members are read when the menu opens: the extension stays the same, so no
 * change in the workspace rebuilds the editor (which would drop the focus), and
 * an editor made before the members were there still offers them.
 */
export function useMentionSuggestion(options?: {
  taskAssigneeIds?: string[]
  /**
   * Fires right after a NO-ACCESS person is inserted from the dropdown, never
   * for an agent: tagging one is a question, not an assignment.
   * Description editors use this for the selection-time access dialog;
   * the create-task form uses it to auto-add the member to the assignee
   * selection. Comment composers rely on the submit-time guard instead.
   */
  onNoAccessSelect?: (user: { id: string; label: string }) => void
  /** Only people: where a mention wakes no agent (daily notes). */
  peopleOnly?: boolean
}) {
  const orgMembers = useWorkspaceMembers()
  const [state, setState] = useState<MentionSuggestionState | null>(null)
  const keyDownRef = useRef<((e: SuggestionKeyDownProps) => boolean) | null>(null)
  const isOpenRef = useRef(false)

  const taskAssigneeIds = options?.taskAssigneeIds

  const peopleOnly = options?.peopleOnly ?? false

  const items = useMemo<MentionItem[]>(
    () =>
      (orgMembers ?? [])
        .filter((m) => !peopleOnly || !m.isAgent)
        .map((m) => ({ id: m._id, label: m.name, role: m.role, isAgent: m.isAgent })),
    [orgMembers, peopleOnly],
  )

  // Without task context (description in the form modal, daily notes, …)
  // everyone counts as having access — no hint.
  function hasAccess(item: MentionItem): boolean {
    if (!taskAssigneeIds) return true
    return item.role === "admin" || taskAssigneeIds.includes(item.id)
  }

  const itemsRef = useRef(items)
  // Written out in full it counts as picked (as on pages), so no agent is asked in vain.
  const typedRef = useRef<(id: string) => void>(() => {})
  useEffect(() => {
    itemsRef.current = items
    typedRef.current = (id) => {
      const item = items.find((one) => one.id === id)
      if (item && !item.isAgent && !hasAccess(item)) options?.onNoAccessSelect?.({ id: item.id, label: item.label })
    }
  })

  const extension = useMemo(() => {
    const show = (props: { query: string; command: (item: MentionItem) => void; clientRect?: (() => DOMRect | null) | null }) => {
      const matches = mentionMatches(itemsRef.current, props.query)
      // Without a match nothing shows, and Enter is Enter.
      isOpenRef.current = matches.length > 0
      setState({ items: matches, command: props.command, clientRect: props.clientRect ?? null })
    }
    return Mention.extend({
      addProseMirrorPlugins() {
        return [
          ...(this.parent?.() ?? []),
          new Plugin({
            props: {
              handleTextInput: (view, from, to, text) =>
                insertTypedChip(view, from, to, text, namedPeople(itemsRef.current), {
                  fullNames: true,
                  onChip: (chip) => { if (chip.type === "mention") typedRef.current(chip.attrs.id) },
                }),
            },
          }),
        ]
      },
    }).configure({
      HTMLAttributes: { class: "mention" },
      suggestion: {
        allowSpaces: true,
        // Read here, not from `props.items`: those arrive a moment after each letter,
        // and an Enter meanwhile would send the comment instead of picking the name.
        items: () => [],
        render: () => ({
          onStart: show,
          onUpdate: show,
          onKeyDown: (props: SuggestionKeyDownProps) => keyDownRef.current?.(props) ?? false,
          onExit: () => { isOpenRef.current = false; setState(null) },
        }),
      },
    })
  }, [])

  function renderMentionDropdown() {
    if (!state) return null
    return (
      <SuggestionDropdown
        items={state.items}
        onSelect={(item) => {
          state.command(item)
          if (!item.isAgent && !hasAccess(item)) {
            options?.onNoAccessSelect?.({ id: item.id, label: item.label })
          }
        }}
        clientRect={state.clientRect}
        onKeyDownRef={keyDownRef}
        renderItem={(item) => (
          <span className="flex w-full items-center justify-between gap-3">
            <span className="min-w-0 truncate">{item.label}</span>
            {item.isAgent ? <Tag className="ml-auto shrink-0">Agent</Tag> : null}
            {!hasAccess(item) && (
              <span className="shrink-0 text-2xs text-muted-foreground">
                Nincs hozzáférése ehhez a taskhoz
              </span>
            )}
          </span>
        )}
        keyExtractor={(item) => item.id}
        maxWidth={MENU_WIDTH}
        aria-label="Mention"
        itemClassName="px-2.5 py-1.5 text-sm"
      />
    )
  }

  return { mentionExtension: extension, mentionOpenRef: isOpenRef, renderMentionDropdown }
}
