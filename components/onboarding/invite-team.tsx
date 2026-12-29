"use client"

import { useEffect, useRef, type RefObject } from "react"
import { CloseNavIcon } from "@/components/icons/nav-icons"
import { isTouch } from "@/components/onboarding/is-touch"
import { StepHelp } from "@/components/onboarding/step-layout"
import type { Invitations } from "@/components/onboarding/use-invitations"
import { isEmailAddress } from "@/convex/lib/emails"
import { Button } from "@/components/ui/button"
import { FloatingFieldFrame, FloatingFieldMessage, messageId, shakeField } from "@/components/ui/floating-field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { fullText, hasAddressBreak, inviteHelp } from "@/lib/onboarding/invites"
import { cn } from "@/lib/utils"

const ID = "onboarding-emails"

/** Who works here too: type or paste addresses, send them together. */
export function InviteTeam({
  invitations,
  open,
  row,
  onDone,
}: {
  invitations: Invitations
  open: boolean
  /** What opens this: it takes the focus when there is nothing left to fill in. */
  row: RefObject<HTMLButtonElement | null>
  onDone: () => void
}) {
  const { draft, type, chips, limit, error, notes, sending, add, remove, send } = invitations
  const input = useRef<HTMLInputElement>(null)

  const isFull = limit !== null && limit.room < 1

  useEffect(() => {
    if (!open) return
    if (isFull) row.current?.focus({ preventScroll: true })
    else if (!isTouch()) input.current?.focus({ preventScroll: true })
  }, [open, isFull, row])

  async function submit() {
    const result = await send()
    if (result === "done") return onDone()
    if (result === "refused") {
      shakeField(input.current)
      input.current?.focus()
    }
  }

  function put(text: string) {
    if (!add(text).fits) shakeField(input.current)
  }

  return (
    <>
      {isFull ? (
        <StepHelp>{fullText(limit.max)}</StepHelp>
      ) : (
        <>
          <div>
            <FloatingFieldFrame
              invalid={!!error}
              className="h-auto min-h-11.5 flex-wrap items-center gap-1.25 px-2 py-1.75 text-sm max-[921px]:text-base"
              onClick={() => input.current?.focus()}
            >
              {chips.map((address) => (
                <Chip
                  key={address}
                  address={address}
                  onRemove={() => {
                    remove(address)
                    input.current?.focus()
                  }}
                />
              ))}
              <Input
                ref={input}
                id={ID}
                variant="ghost"
                inputSize="inherit"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-label="E-mail addresses"
                aria-describedby={messageId(ID)}
                aria-invalid={error ? true : undefined}
                placeholder={chips.length > 0 ? undefined : "anna@studio.com"}
                className="w-auto min-w-15 flex-[1_1_60px] px-1.5 py-1.25 placeholder:text-subtle-foreground aria-invalid:text-foreground"
                value={draft}
                onChange={(event) => {
                  const text = event.target.value
                  if (hasAddressBreak(text)) put(text)
                  else type(text)
                }}
                onBlur={() => {
                  if (draft.trim()) put(draft)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (draft.trim()) put(draft)
                    else void submit()
                  }
                  if (event.key === "Backspace" && draft === "" && chips.length > 0) remove(chips[chips.length - 1])
                }}
              />
            </FloatingFieldFrame>
            <FloatingFieldMessage id={ID} error={error} help={inviteHelp(limit, chips.length)} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="lg"
            aria-busy={sending || undefined}
            className={cn("border-connector", sending && "pointer-events-none")}
            // The field would take what is typed on its own when it loses the focus.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => void submit()}
          >
            {sending ? <Spinner aria-label="Sending" /> : null}
            {chips.length > 1 ? `Send ${chips.length} invites` : "Send invite"}
          </Button>
        </>
      )}
      <ul role="status" className="flex flex-col gap-1 empty:hidden">
        {notes.map((note) => (
          <li key={note} className="text-xs leading-4.25 wrap-anywhere text-muted-foreground">
            {note}
          </li>
        ))}
      </ul>
    </>
  )
}

function Chip({ address, onRemove }: { address: string; onRemove: () => void }) {
  return (
    <span
      data-wrong={!isEmailAddress(address) || undefined}
      className="inline-flex h-7.5 max-w-full animate-in items-center gap-0.5 rounded-md bg-muted pr-1 pl-2.5 text-ui duration-160 fade-in-0 zoom-in-92 data-wrong:bg-destructive/10 data-wrong:text-destructive motion-reduce:animate-none"
    >
      <span className="truncate">{address}</span>
      <Button
        type="button"
        variant="quiet"
        size="icon-xs"
        aria-label={`Remove ${address}`}
        className="relative size-5 text-current pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
        onPointerDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <CloseNavIcon className="size-3" />
      </Button>
    </span>
  )
}
