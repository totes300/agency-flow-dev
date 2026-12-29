"use client"

import { useMemo, useRef, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { toast } from "sonner"
import { EditorContext } from "@/components/workflows/editor-context"
import { plainWords } from "@/components/workflows/plain-words"
import { focusStep } from "@/components/workflows/flow/focus-step"
import { PublishDialog, type ToPublish } from "@/components/workflows/publish-dialog"
import { WorkflowRuns } from "@/components/workflows/runs/workflow-runs"
import { stepLabel } from "@/components/workflows/steps/catalog"
import { useDraft, type Workflow } from "@/components/workflows/use-draft"
import { WorkflowEditor } from "@/components/workflows/workflow-editor"
import { WorkflowToolbar } from "@/components/workflows/workflow-toolbar"
import { TASK_VIEW_PANEL_CLASS } from "@/components/task-view/task-view-skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"
import { WORKFLOW_VIEWS } from "@/lib/workflows/links"
import { sameContent } from "@/convex/workflows/model"
import { namesOf, type WorkspaceRefs } from "@/lib/workflows/names"
import { readableProblems } from "@/lib/workflows/problems"
import { kindOf } from "@/lib/workflows/subjects"
import { selectionOf, type Selection } from "@/lib/workflows/selection"

/** The editor and the runs of one loaded workflow, with the draft they share. */
export function WorkflowView({ workflow, refs }: { workflow: Workflow; refs: WorkspaceRefs }) {
  const draft = useDraft(workflow)
  const toolbar = useRef<HTMLDivElement>(null)
  const [{ view, run }, setUrl] = useQueryStates({ view: parseAsStringLiteral(WORKFLOW_VIEWS).withDefault("editor"), run: parseAsString })
  const [selection, setSelection] = useState<Selection>(null)
  const [wantsLive, setWantsLive] = useState(false)
  const [toPublish, setToPublish] = useState<ToPublish | null>(null)
  useBreadcrumbTitle(draft.name.trim() || workflow.name)

  const { live } = workflow
  const hasChanges = !live || !sameContent(live.definition, draft.definition)
  const showsLive = wantsLive && hasChanges && live !== null
  const shown = showsLive ? live.definition : draft.definition
  // They are about the draft the server has, which is a moment behind.
  const problems = useMemo(() => readableProblems(workflow.problems, workflow.draft), [workflow.problems, workflow.draft])

  const kind = kindOf(shown.trigger)
  const names = useMemo(() => namesOf(refs, kind), [refs, kind])
  const { _id: workflowId, request } = workflow
  const context = useMemo(() => ({ refs, names, definition: shown, workflowId, request, stepLabel }), [refs, names, shown, workflowId, request])

  const { trigger } = draft.definition
  return (
    <EditorContext value={context}>
      <div className={TASK_VIEW_PANEL_CLASS} data-full-bleed data-fill>
        <WorkflowToolbar
          ref={toolbar}
          workflow={workflow}
          draft={draft}
          hasChanges={hasChanges}
          problemCount={problems.length}
          onFinish={() => {
            setWantsLive(false)
            setSelection(selectionOf(problems[0].at))
            void setUrl({ view: "editor", run: null })
          }}
          isEditing={view === "editor"}
          showsLive={showsLive}
          onShowLive={setWantsLive}
          onDiscard={() => {
            if (!live) return
            draft.change(live.definition)
            setWantsLive(false)
            toast("Back to what is live", { description: "Undo brings your changes back." })
          }}
          onPublish={() => {
            if (trigger) setToPublish({ trigger, words: plainWords(draft.definition, names), saved: draft.flush() })
          }}
        >
          <Tabs value={view} onValueChange={(next) => void setUrl({ view: next as typeof view, run: null })}>
            <TabsList variant="pill" aria-label="Workflow">
              <TabsTrigger value="editor">Editor</TabsTrigger>
              <TabsTrigger value="runs">Runs</TabsTrigger>
            </TabsList>
          </Tabs>
        </WorkflowToolbar>
        {view === "editor" ? (
          <WorkflowEditor workflow={workflow} draft={draft} shown={shown} showsLive={showsLive} problems={problems} selection={selection} onSelect={setSelection} />
        ) : (
          <WorkflowRuns
            workflow={workflow}
            hasChanges={hasChanges}
            runId={run}
            onPickRun={(id) => void setUrl({ run: id })}
            onFixStep={(stepId) => {
              setSelection({ kind: "step", id: stepId })
              setWantsLive(false)
              void setUrl({ view: null, run: null })
              focusStep(stepId)
            }}
          />
        )}
      </div>
      {toPublish ? (
        <PublishDialog workflow={workflow} toPublish={toPublish} name={draft.name} onRename={draft.rename} flush={draft.flush} toolbar={toolbar} onClose={() => setToPublish(null)} />
      ) : null}
    </EditorContext>
  )
}
