"use client"

import { useEffect, useId, useState, type ComponentType, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { ChevronDownIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { SubjectKind } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { StatusIcon } from "@/components/icons/status-icon"
import { UserAvatar } from "@/components/user-avatar"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { formatInvoiceIdentifier } from "@/lib/format"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { SUBJECT_WORDS } from "@/lib/workflows/subjects"

/** One record to test on, as it is called in a list. */
export type PickedRecord = { id: string; key: string; title: string }
type FoundRecord = PickedRecord & { icon?: ReactNode }

type Search = ComponentType<{ onPick: (record: PickedRecord) => void }>
const LIMIT = 20
const SEARCH_DEBOUNCE_MS = 200

/** Where the records of each kind come from. A set time and a request have none. */
const SEARCHES: Partial<Record<SubjectKind, Search>> = { task: TaskSearch, invoice: InvoiceSearch, project: RetainerSearch, client: ClientSearch, member: PersonSearch }
export const canPickRecord = (kind: SubjectKind): boolean => kind in SEARCHES

/** Any record of the workspace the workflow could be about. */
export function RecordPicker({ kind, value, onPick }: { kind: SubjectKind; value: PickedRecord | null; onPick: (record: PickedRecord) => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const Search = SEARCHES[kind]
  const what = SUBJECT_WORDS[kind]
  if (!Search) return null
  return (
    <Field>
      <FieldLabel htmlFor={id}>With this {what}</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="field" size="lg" className="w-full min-w-0 justify-start" data-placeholder={value ? undefined : ""}>
            {value?.key ? <span className="text-xs text-muted-foreground tabular-nums">{value.key}</span> : null}
            <span className="min-w-0 flex-1 truncate text-left">{value?.title ?? `Choose a${/^[aeiou]/.test(what) ? "n" : ""} ${what}`}</span>
            <ChevronDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 gap-0 p-0">
          <Search
            onPick={(record) => {
              setOpen(false)
              onPick(record)
            }}
          />
        </PopoverContent>
      </Popover>
    </Field>
  )
}

/** Found by the server: closed tasks and sub-tasks can start a workflow too. */
function TaskSearch({ onPick }: { onPick: (record: PickedRecord) => void }) {
  const { refs } = useEditorContext()
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [input])
  const found = useQuery(api.tasks.queries.pickerCandidates, { search: search || undefined, includeClosed: true, includeSubtasks: true, limit: LIMIT })
  // The last results stay while the next ones load.
  const tasks = useLastDefined(found)?.map(({ _id, identifier, title, statusId }) => {
    const status = refs.statuses.find((other) => other._id === statusId)
    return { id: _id, key: identifier ?? "", title, icon: status ? <StatusIcon icon={status.icon} color={status.color} /> : null }
  })
  return <Results what="tasks" input={input} onInput={setInput} records={tasks} isLoading={!found || search !== input.trim()} onPick={onPick} />
}

function InvoiceSearch({ onPick }: { onPick: (record: PickedRecord) => void }) {
  const invoices = useQuery(api.invoices.listAllInvoices, {})
  const records = invoices
    ?.filter(({ status }) => status !== "void" && status !== "draft")
    .map(({ _id, prefix, number, clientName }) => ({ id: _id, key: formatInvoiceIdentifier(prefix, number), title: clientName }))
  return <LocalSearch what="invoices" records={records} onPick={onPick} />
}

function RetainerSearch({ onPick }: { onPick: (record: PickedRecord) => void }) {
  const projects = useQuery(api.projects.list, { billingType: "retainer" })
  const records = projects?.filter(({ retainerStatus }) => retainerStatus !== "inactive").map(({ _id, code, name }) => ({ id: _id, key: code, title: name }))
  return <LocalSearch what="retainers" records={records} onPick={onPick} />
}

function ClientSearch({ onPick }: { onPick: (record: PickedRecord) => void }) {
  const { refs } = useEditorContext()
  return <LocalSearch what="clients" records={refs.clients.filter(({ archived }) => !archived).map(({ _id, name }) => ({ id: _id, key: "", title: name }))} onPick={onPick} />
}

function PersonSearch({ onPick }: { onPick: (record: PickedRecord) => void }) {
  const { refs } = useEditorContext()
  const people = refs.members.filter(({ isAgent }) => !isAgent).map(({ _id, name, imageUrl }) => ({ id: _id, key: "", title: name, icon: <UserAvatar size="xs" name={name} imageUrl={imageUrl} /> }))
  return <LocalSearch what="people" records={people} onPick={onPick} />
}

/** A list that is here already. */
function LocalSearch({ what, records, onPick }: { what: string; records: readonly FoundRecord[] | undefined; onPick: (record: PickedRecord) => void }) {
  const [input, setInput] = useState("")
  const words = input.trim().toLowerCase()
  const found = records?.filter(({ key, title }) => `${key} ${title}`.toLowerCase().includes(words)).slice(0, LIMIT)
  return <Results what={what} input={input} onInput={setInput} records={found} isLoading={!records} onPick={onPick} />
}

function Results({ what, input, onInput, records, isLoading, onPick }: { what: string; input: string; onInput: (text: string) => void; records: readonly FoundRecord[] | undefined; isLoading: boolean; onPick: (record: PickedRecord) => void }) {
  // New results start at their first one: cmdk would stay on a row that is gone.
  const [picked, setPicked] = useState<{ input: string; id: string } | null>(null)
  const selected = picked?.input === input && records?.some(({ id }) => id === picked.id) ? picked.id : (records?.[0]?.id ?? "")
  return (
    <Command
      shouldFilter={false}
      loop
      value={selected}
      onValueChange={(id) => setPicked({ input, id })}
      onKeyDown={(e) => {
        // Not one of the search before.
        if (e.key === "Enter" && isLoading) e.preventDefault()
      }}
    >
      <CommandInput value={input} onValueChange={onInput} placeholder={`Search ${what}…`} aria-label={`Search ${what}`} />
      <CommandList aria-busy={isLoading}>
        {records ? <CommandEmpty>{input.trim() ? `No ${what} found` : `This workspace has no ${what} yet`}</CommandEmpty> : null}
        <CommandGroup>
          {records?.map(({ id, key, title, icon }) => (
            <CommandItem key={id} value={id} onSelect={() => onPick({ id, key, title })}>
              {icon}
              {key ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{key}</span> : null}
              <span className="truncate">{title}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
