"use client"

import { useId, useState } from "react"
import { ChevronDownIcon, HashIcon, LockIcon } from "lucide-react"
import { useSlackChannels, type SlackChannel } from "@/components/workflows/fields/use-slack-channels"
import type { StepOf } from "@/components/workflows/kinds"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"

type Channel = Extract<StepOf<"slack">["to"], { kind: "channel" }>

const toChannel = ({ id, name, isShared }: SlackChannel): Channel => ({ kind: "channel", id, name, isShared })

/** A channel of the connected Slack. One that another company reads has to be chosen twice. */
export function ChannelField({ value, onChange }: { value: Channel | null; onChange: (channel: Channel) => void }) {
  const id = useId()
  const slack = useSlackChannels()
  const [isOpen, setIsOpen] = useState(false)
  const [asked, setAsked] = useState<SlackChannel | null>(null)
  const open = (next: boolean) => {
    setIsOpen(next)
    // Each time: the app may have been invited to one meanwhile.
    if (next) void slack.load()
  }
  const pick = (channel: SlackChannel) => {
    setIsOpen(false)
    if (channel.isShared) setAsked(channel)
    else onChange(toChannel(channel))
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>Channel</FieldLabel>
      <Popover open={isOpen} onOpenChange={open}>
        <PopoverTrigger asChild>
          <Button id={id} variant="field" size="lg" className="w-full min-w-0 justify-start" data-placeholder={value ? undefined : ""}>
            <HashIcon className="text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-left">{value?.name ?? "Choose a channel"}</span>
            <ChevronDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 gap-0 p-0">
          <ChannelList slack={slack} chosenId={value?.id ?? null} onPick={pick} />
        </PopoverContent>
      </Popover>
      {value?.isShared ? <FieldDescription className="text-warning">Shared with another company: its people read this too.</FieldDescription> : null}
      <ConfirmDialog
        open={asked !== null}
        onOpenChange={(next) => !next && setAsked(null)}
        title={`Write to #${asked?.name ?? ""}?`}
        description="This channel is shared with another company. Its people will read everything this step writes, such as the names of tasks and clients."
        confirmLabel="Use this channel"
        onConfirm={() => asked && onChange(toChannel(asked))}
      />
    </Field>
  )
}

function ChannelList({ slack: { channels, error, isLoading, load }, chosenId, onPick }: { slack: ReturnType<typeof useSlackChannels>; chosenId: string | null; onPick: (channel: SlackChannel) => void }) {
  if (error !== null) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-3 text-ui">
        <p>{error}</p>
        <Button variant="outline" size="sm" disabled={isLoading} onClick={() => void load()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!channels) {
    return (
      <p role="status" className="flex items-center gap-2 p-3 text-ui text-muted-foreground">
        <Spinner />
        Asking Slack for its channels…
      </p>
    )
  }
  return (
    <Command>
      {/* The list arrives after the popover took the focus. */}
      <CommandInput autoFocus placeholder="Search channels…" aria-label="Search channels" />
      <CommandList aria-busy={isLoading}>
        <CommandEmpty>No channels found</CommandEmpty>
        <CommandGroup>
          {channels.map((channel) => {
            const Icon = channel.isPrivate ? LockIcon : HashIcon
            return (
              <CommandItem key={channel.id} value={channel.id} keywords={[channel.name]} data-checked={channel.id === chosenId} onSelect={() => onPick(channel)}>
                <Icon aria-label={channel.isPrivate ? "Private" : undefined} className="text-muted-foreground" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{channel.name}</span>
                  {channel.isShared ? <span className="text-xs text-warning">Shared with another company</span> : null}
                </span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
      <p className="border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">Is a private channel missing? Invite the app to it in Slack, then open this list again.</p>
    </Command>
  )
}
