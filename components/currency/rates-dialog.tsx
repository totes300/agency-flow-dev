"use client"

import { toast } from "sonner"

import { RatesView } from "@/components/currency/rates-view"
import { FormModal } from "@/components/ui/form-modal"
import type { Currency } from "@/convex/lib/constants"

/** The rates of a currency in a dialog of their own. */
export function RatesDialog({ currency, open, onClose }: { currency: Currency; open: boolean; onClose: () => void }) {
  return (
    <FormModal
      surface="sheet"
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <RatesView
        currency={currency}
        onDone={() => {
          onClose()
          toast.success(`${currency} rates saved`)
        }}
      />
    </FormModal>
  )
}
