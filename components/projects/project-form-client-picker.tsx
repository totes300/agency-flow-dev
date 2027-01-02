"use client"

import { useRef, useState } from "react"
import { PlusIcon } from "lucide-react"

import { ClientColorAvatar } from "@/components/clients/client-color-avatar"
import { isTouch } from "@/components/onboarding/is-touch"
import type { ClientChoice } from "@/components/projects/project-form-values"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { FormPanelButton } from "@/components/ui/form-panel"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { fold } from "@/lib/fold"

export type PickableClient = Pick<Doc<"clients">, "_id" | "name" | "currency">

/** Finds a client, or adds the name that was typed as a new one. In a `FormPanelRow`. */
export function ProjectFormClientPicker({
  id,
  labelId,
  clients,
  value,
  onSelect,
}: {
  id: string
  labelId: string
  /** Undefined while they load: nothing can be added yet, it may be there already. */
  clients: readonly PickableClient[] | undefined
  value: ClientChoice | null
  onSelect: (choice: ClientChoice) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const trigger = useRef<HTMLButtonElement>(null)

  const newName = value && "newName" in value ? value.newName : undefined
  const chosenId: Id<"clients"> | undefined = value && "id" in value ? value.id : undefined
  const chosen = clients?.find((client) => client._id === chosenId)

  function toggle(next: boolean) {
    setOpen(next)
    // A new name is there to be corrected, selected so that typing replaces it.
    if (next) setQuery(newName ?? "")
  }

  function choose(choice: ClientChoice) {
    onSelect(choice)
    setOpen(false)
  }

  const typed = query.trim()
  const found = clients
    ?.filter((client) => fold(client.name).includes(fold(typed)))
    .sort((a, b) => a.name.localeCompare(b.name))
  const canAdd =
    clients !== undefined && typed !== "" && !clients.some((client) => client.name.toLowerCase() === typed.toLowerCase())

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <FormPanelButton
          ref={trigger}
          id={id}
          labelId={labelId}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
            event.preventDefault()
            toggle(true)
          }}
        >
          {newName !== undefined ? (
            <>
              <ClientTile name={newName} />
              <span className="min-w-0 truncate font-medium">{newName}</span>{" "}
              <span className="text-muted-foreground">New</span>
            </>
          ) : chosen ? (
            <>
              <ClientTile name={chosen.name} />
              <span className="min-w-0 truncate font-medium">{chosen.name}</span>
            </>
          ) : (
            <span className="truncate text-muted-foreground">Choose or add a client</span>
          )}
        </FormPanelButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        aria-label="Client"
        className="w-80 max-w-[calc(100vw-3rem)] gap-0 rounded-xl p-0 shadow-lg"
        // On a touch screen the keyboard would cover the list; the search is one tap away.
        onOpenAutoFocus={(event) => {
          if (isTouch()) event.preventDefault()
        }}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return
          // On to the next field, as from a closed one.
          event.stopPropagation()
          trigger.current?.focus()
          setOpen(false)
        }}
      >
        <Command shouldFilter={false} defaultValue={chosenId} label="Find or add a client">
          <CommandInput
            aria-label="Find or add a client"
            aria-describedby={typed ? undefined : `${id}-help`}
            placeholder="Find or add a client"
            value={query}
            onValueChange={setQuery}
            maxLength={200}
            className="max-md:text-base"
          />
          <CommandList className="scrollbar-thin overscroll-contain">
            {found && (found.length > 0 || canAdd) ? (
              <CommandGroup>
                {found.map((client) => (
                  <CommandItem
                    key={client._id}
                    value={client._id}
                    data-checked={client._id === chosenId}
                    className="h-9 gap-2.5"
                    onSelect={() => choose({ id: client._id })}
                  >
                    <ClientTile name={client.name} />
                    <span className="min-w-0 flex-1 truncate font-medium">{client.name}</span>{" "}
                    <span className="text-xs text-muted-foreground">{client.currency}</span>
                  </CommandItem>
                ))}
                {canAdd ? (
                  <CommandItem value="add" className="h-9 gap-2.5" onSelect={() => choose({ newName: typed })}>
                    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
                      <PlusIcon />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      Add <span className="font-medium">{typed}</span>
                    </span>
                  </CommandItem>
                ) : null}
              </CommandGroup>
            ) : null}
          </CommandList>
          {typed ? null : (
            <p id={`${id}-help`} className="px-3 pt-1 pb-2 text-xs text-muted-foreground">
              Type a name to add a new client
            </p>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const ClientTile = ({ name }: { name: string }) => (
  <span aria-hidden className="flex shrink-0">
    <ClientColorAvatar name={name} className="size-6 rounded-md" />
  </span>
)
