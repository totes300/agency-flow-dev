"use client"

import { useState, type FormEvent, type ReactNode } from "react"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"
import { formatDateToYMD } from "@/lib/format"
import { parseAmount } from "@/lib/parse-amount"

/** Title, one field, Cancel and one primary button; a server refusal shows under the field. */
function OneFieldDialog({
  title,
  description,
  submitLabel,
  onClose,
  onSubmit,
  children,
}: {
  title: string
  description: string
  submitLabel: string
  onClose: () => void
  onSubmit: () => Promise<void>
  children: (error: string | null) => ReactNode
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    try {
      await onSubmit()
      onClose()
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong. Try again."))
      setPending(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <FieldGroup>{children(error)}</FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Mark an invoice as paid, on the day the money arrived. */
export function MarkPaidDialog({
  invoiceId,
  name,
  amount,
  onClose,
}: {
  invoiceId: Id<"invoices">
  name: string
  amount: string
  onClose: () => void
}) {
  const changeStatus = useMutation(api.invoices.changeInvoiceStatus)
  const [today] = useState(() => new Date())
  const [date, setDate] = useState<Date | undefined>(today)
  return (
    <OneFieldDialog
      title={`Mark ${name} as paid`}
      description={`${amount} received in full.`}
      submitLabel="Mark as paid"
      onClose={onClose}
      onSubmit={async () => {
        // Untouched = now: the server knows the organization's today, the browser does not.
        const paidOn = date && formatDateToYMD(date) !== formatDateToYMD(today) ? formatDateToYMD(date) : undefined
        await changeStatus({ id: invoiceId, newStatus: "paid", paidOn })
        toast.success(`${name} marked as paid`, {
          action: {
            label: "Undo",
            onClick: () =>
              void changeStatus({ id: invoiceId, newStatus: "invoiced" }).catch((err) => toastError(err, "Couldn't undo")),
          },
        })
      }}
    >
      {(error) => (
        <Field data-invalid={error !== null}>
          <FieldLabel htmlFor="paid-on">Payment date</FieldLabel>
          <DatePicker id="paid-on" value={date} onChange={(d) => d && setDate(d)} aria-invalid={error !== null} />
          {error ? <FieldError>{error}</FieldError> : null}
        </Field>
      )}
    </OneFieldDialog>
  )
}

/** Set a retainer's missing overage rate without leaving the page. */
export function SetRateDialog({
  projectId,
  projectName,
  currency,
  onClose,
}: {
  projectId: Id<"projects">
  projectName: string
  currency: string
  onClose: () => void
}) {
  const updateRetainer = useMutation(api.projects.updateRetainer)
  const [value, setValue] = useState("")
  return (
    <OneFieldDialog
      title="Set overage rate"
      description={`${projectName} has no rate for time over the retainer.`}
      submitLabel="Set rate"
      onClose={onClose}
      onSubmit={async () => {
        const rate = parseAmount(value)
        if (!Number.isFinite(rate) || rate <= 0) throw new Error("Enter an hourly rate above 0.")
        await updateRetainer({ id: projectId, overageRate: rate, confirmed: true })
        toast.success("Overage rate set")
      }}
    >
      {(error) => (
        <Field data-invalid={error !== null}>
          <FieldLabel htmlFor="overage-rate">Rate per hour</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="overage-rate"
              inputMode="decimal"
              autoFocus
              placeholder="0.00"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={error !== null}
            />
            <InputGroupAddon align="inline-end">{currency} / h</InputGroupAddon>
          </InputGroup>
          {error ? <FieldError>{error}</FieldError> : <FieldDescription>Applies to every open period of the project.</FieldDescription>}
        </Field>
      )}
    </OneFieldDialog>
  )
}
