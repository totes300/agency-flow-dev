"use client"

import type { KeyboardEvent, ReactNode, Ref } from "react"
import { SearchIcon } from "lucide-react"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"

type FindFieldProps = {
  label: string
  value: string
  onType: (text: string) => void
  onClear: () => void
  onEnter?: (isBack: boolean) => void
  /** What was found, said at the end of the field. */
  said: ReactNode
  inputRef?: Ref<HTMLInputElement>
}

/** Where words are typed that emails are searched for. Escape empties it. */
export function FindField({ label, value, onType, onClear, onEnter, said, inputRef }: FindFieldProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && onEnter) {
      e.preventDefault()
      onEnter(e.shiftKey)
    } else if (e.key === "Escape" && value !== "") {
      // The panel around it closes with the next one.
      e.preventDefault()
      e.stopPropagation()
      onClear()
    }
  }
  return (
    <InputGroup size="md" className="min-w-0 flex-1">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        inputSize="sm"
        autoComplete="off"
        enterKeyHint="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onType(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <InputGroupAddon align="inline-end">
        <span aria-live="polite" className="text-xs font-normal whitespace-nowrap tabular-nums">{said}</span>
      </InputGroupAddon>
    </InputGroup>
  )
}
