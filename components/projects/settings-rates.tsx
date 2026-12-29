"use client"

import { useState } from "react"
import { useQuery, useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Card, CardDescription, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { RotateCcwIcon } from "lucide-react"
import { useDefaultAssignees, type DefaultAssignee } from "@/lib/hooks/use-default-assignees"
import { categoryRateHints } from "@/lib/rate-hints"
import { cn } from "@/lib/utils"

type ProjectData = {
  billingType: string
  currency: string
}


export function SettingsRates({
  projectId,
  project,
  teamMembers = [],
  defaultAssignees = [],
}: {
  projectId: Id<"projects">
  project: ProjectData
  teamMembers?: Id<"users">[]
  defaultAssignees?: DefaultAssignee[]
}) {
  const categories = useQuery(api.workCategories.list, { includeArchived: false })
  const overrides = useQuery(api.projectRateOverrides.listForProject, { projectId })
  const categoryRates = useQuery(api.categoryRates.list, {})
  const orgSettings = useQuery(api.orgSettings.get, {})
  const orgMembers = useQuery(api.orgMembers.listOrgMembers, {})
  const upsertOverride = useMutation(api.projectRateOverrides.upsert)
  const removeOverride = useMutation(api.projectRateOverrides.remove)

  const teamMemberOptions = orgMembers?.filter((m) => teamMembers.some((id) => id.toString() === m._id.toString())) ?? []
  const hasTeam = teamMemberOptions.length > 0
  const { assigneeForCategory, handleAssigneeChange } = useDefaultAssignees(projectId, defaultAssignees)

  const [savingId, setSavingId] = useState<string | null>(null)

  // Build maps
  const overrideMap = new Map(
    (overrides ?? []).map((o) => [o.workCategoryId.toString(), o])
  )
  const defaultRateOf = categoryRateHints(categoryRates, orgSettings, project.currency)

  async function handleRateSave(workCategoryId: Id<"workCategories">, rateStr: string) {
    const rate = parseFloat(rateStr)
    if (isNaN(rate) || rate < 0) return

    setSavingId(workCategoryId)
    try {
      await upsertOverride({ projectId, workCategoryId, billableRate: rate })
      toast.success("Rate override saved")
    } catch (err) {
      toastError(err, "Failed to save rate")
    } finally {
      setSavingId(null)
    }
  }

  async function handleResetToDefault(overrideId: Id<"projectRateOverrides">, categoryName: string) {
    setSavingId(overrideId)
    try {
      await removeOverride({ id: overrideId })
      toast.success(`${categoryName} reset to workspace default`)
    } catch (err) {
      toastError(err, "Failed to reset rate")
    } finally {
      setSavingId(null)
    }
  }

  if (!categories || overrides === undefined || !categoryRates || orgSettings === undefined) return null

  const activeCategories = categories.filter((c) => !c.archivedAt)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Billable rates</CardTitle>
        <CardDescription>
          Rates default to your workspace rates. Override per category for this project only.
        </CardDescription>
      </CardHeader>
      <CardContent>

        {/* Header */}
        <div className={`grid ${hasTeam ? "grid-cols-[minmax(120px,2fr)_120px_minmax(110px,1.5fr)]" : "grid-cols-[minmax(140px,2fr)_120px]"} items-center gap-3 px-1 pb-1 text-xs font-medium text-muted-foreground`}>
          <span>Category</span>
          <span>Rate ({project.currency}/h)</span>
          {hasTeam && <span>Default assignee</span>}
        </div>

        {/* Rows */}
        {activeCategories.map((cat) => {
          const override = overrideMap.get(cat._id.toString())
          const defaultRate = defaultRateOf(cat._id)
          return (
            <CategoryRateRow
              key={cat._id}
              categoryId={cat._id}
              categoryName={cat.name}
              overrideId={override?._id}
              overrideRate={override?.billableRate}
              defaultRate={defaultRate}
              saving={savingId === cat._id || savingId === override?._id}
              onSave={(rate) => void handleRateSave(cat._id, rate)}
              onReset={override ? () => void handleResetToDefault(override._id, cat.name) : undefined}
              hasTeam={hasTeam}
              assignee={assigneeForCategory(cat._id)}
              onAssigneeChange={(v) => handleAssigneeChange(cat._id, v)}
              teamMemberOptions={teamMemberOptions}
            />
          )
        })}
      </CardContent>
    </Card>
  )
}

function CategoryRateRow({
  categoryName,
  overrideRate,
  defaultRate,
  saving,
  onSave,
  onReset,
  hasTeam,
  assignee,
  onAssigneeChange,
  teamMemberOptions,
}: {
  categoryId: Id<"workCategories">
  categoryName: string
  overrideId: Id<"projectRateOverrides"> | undefined
  overrideRate: number | undefined
  defaultRate: number | undefined
  saving: boolean
  onSave: (rate: string) => void
  onReset: (() => void) | undefined
  hasTeam: boolean
  assignee: string
  onAssigneeChange: (v: string) => void
  teamMemberOptions: Array<{ _id: Id<"users">; name: string }>
}) {
  // Draft tracks in-progress typing. null = not editing, show the committed value.
  const [draft, setDraft] = useState<string | null>(null)
  const isOverride = overrideRate != null
  const displayValue = draft ?? (isOverride ? String(overrideRate) : "")
  const placeholderText = defaultRate != null ? String(defaultRate) : "—"

  function handleBlur() {
    if (draft === null) return
    const parsed = parseFloat(draft)
    if (draft && !isNaN(parsed) && parsed >= 0) {
      onSave(draft)
    }
    setDraft(null)
  }

  return (
    <div className={cn(
      "grid items-center gap-3 px-1 py-1",
      hasTeam ? "grid-cols-[minmax(120px,2fr)_120px_minmax(110px,1.5fr)]" : "grid-cols-[minmax(140px,2fr)_120px]",
    )}>
      <span className="text-sm">{categoryName}</span>

      <div className="flex items-center gap-1">
        {saving ? (
          <Spinner className="size-3.5 text-muted-foreground" />
        ) : (
          <>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={displayValue}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => setDraft(displayValue)}
              onBlur={handleBlur}
              placeholder={placeholderText}
              aria-label={`Rate for ${categoryName}`}
              variant="cell"
              inputSize="sm"
              className={cn("tabular-nums", !isOverride && draft === null && "text-muted-foreground")}
            />
            {isOverride && onReset && (
              <TooltipProvider delayDuration={300}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      onClick={onReset}
                      variant="quiet"
                      size="icon-xs"
                      aria-label={`Reset ${categoryName} to workspace default`}
                    >
                      <RotateCcwIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    Reset to default{defaultRate != null ? ` (${defaultRate})` : ""}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
          </>
        )}
      </div>

      {/* Assignee */}
      {hasTeam && (
        <Select
          value={assignee}
          onValueChange={(v) => onAssigneeChange(v === "__none__" ? "" : v)}
        >
          <SelectTrigger variant="ghost" aria-label={`Person for ${categoryName}`}>
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">None</SelectItem>
            {teamMemberOptions.map((m) => (
              <SelectItem key={m._id} value={m._id}>{m.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}
