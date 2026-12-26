"use client"

import { useId, useState, type KeyboardEvent, type RefObject } from "react"
import { PlusNavIcon, SunNavIcon } from "@/components/icons/nav-icons"
import { rowHint } from "@/components/my-tasks/today-model"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskRowDTO } from "@/components/task-view/row-model"
import { Input } from "@/components/ui/input"
import { Option } from "@/components/ui/option"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export type Suggestion = { task: TaskRowDTO; client: string | null }

/**
 * The next line of the day: a title and Enter make a new task, and while you
 * write, the tasks you already have are offered below it (↑ ↓ and Enter, or a
 * click). The focus never leaves the line.
 */
export function WritingLine({
  inputRef,
  suggestions,
  today,
  onAsk,
  onCreate,
  onPick,
}: {
  inputRef: RefObject<HTMLInputElement | null>
  suggestions: readonly Suggestion[]
  today: string
  /** What is written, while suggestions are wanted; null when they are not. */
  onAsk: (text: string | null) => void
  /** False when it was refused: the title comes back to the line. */
  onCreate: (title: string) => Promise<boolean>
  onPick: (task: TaskRowDTO) => void
}) {
  const listId = useId()
  const [text, setText] = useState("")
  const [asking, setAsking] = useState(false)
  /** The highlighted suggestion, by task: the list can change under it. */
  const [activeId, setActiveId] = useState<Id<"tasks"> | null>(null)
  const title = text.trim()
  const open = asking && suggestions.length > 0
  const active = open ? suggestions.findIndex((s) => s.task._id === activeId) : -1
  const activeTask = suggestions[active]?.task

  const ask = (value: string) => {
    setAsking(true)
    onAsk(value.trim())
  }
  const close = () => {
    setAsking(false)
    setActiveId(null)
    onAsk(null)
  }
  const clear = () => {
    setText("")
    close()
  }
  const pick = (task: TaskRowDTO) => {
    onPick(task)
    clear()
  }

  const create = async () => {
    clear()
    const isSaved = await onCreate(title)
    if (!isSaved) setText((written) => written || title)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      if (!asking) ask(text)
      // One step past either end is the line itself: Enter then writes a new task.
      const places = suggestions.length + 1
      const step = e.key === "ArrowDown" ? 1 : -1
      setActiveId(suggestions[((active + 1 + step + places) % places) - 1]?.task._id ?? null)
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (activeTask) pick(activeTask)
      else if (title) void create()
    } else if (e.key === "Escape") {
      // The first one closes the list, the next one leaves the line; neither closes the open task.
      e.stopPropagation()
      if (open) close()
      else e.currentTarget.blur()
    }
  }

  return (
    <Popover open={open}>
      <label className="group/write relative flex h-11 cursor-text items-center rounded-lg text-sm">
        <span
          aria-hidden="true"
          className="flex w-9.5 shrink-0 justify-center text-subtle-foreground transition-colors duration-150 group-focus-within/write:text-primary"
        >
          {title ? <span className="size-4.5 rounded-sm border-[1.5px] border-current bg-card" /> : <PlusNavIcon />}
        </span>
        <Input
          ref={inputRef}
          variant="ghost"
          inputSize="inherit"
          className="flex-1 self-stretch"
          value={text}
          placeholder="Add a task"
          aria-label="Add a task for today"
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeTask ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setText(e.target.value)
            setActiveId(null)
            ask(e.target.value)
          }}
          onFocus={() => ask(text)}
          onClick={() => ask(text)}
          onBlur={close}
          onKeyDown={onKeyDown}
        />
        <PopoverAnchor asChild>
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 left-7" />
        </PopoverAnchor>
      </label>
      <PopoverContent
        // The input owns the list: the box around it is nothing of its own.
        role="presentation"
        align="start"
        sideOffset={0}
        className="w-(--radix-popover-trigger-width) gap-0 p-1.5 key-input:animate-none"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onPointerDown={(e) => e.preventDefault()}
      >
        <p id={`${listId}-label`} className="px-2 py-1.5 text-xs text-muted-foreground">
          {title ? "Already in your tasks" : "From your tasks"}
        </p>
        <div id={listId} role="listbox" aria-labelledby={`${listId}-label`}>
          {suggestions.map(({ task, client }, i) => {
            const due = rowHint({ dueDate: task.dueDate, from: null, hasNews: false }, today)
            return (
              <Option
                key={task._id}
                id={`${listId}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === active}
                active={i === active}
                className="gap-2.5"
                onClick={() => pick(task)}
              >
                <SunNavIcon />
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="w-23 shrink-0 truncate text-xs text-muted-foreground max-md:hidden">{client}</span>
                <span className={cn("w-19 shrink-0 text-right text-xs", due?.late ? "text-destructive" : "text-muted-foreground")}>
                  {due?.text}
                </span>
              </Option>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
