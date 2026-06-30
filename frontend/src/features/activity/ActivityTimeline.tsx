import type { ComponentType } from 'react'
import { useState } from 'react'
import { AlertTriangle, ChevronDown, FilePenLine, MousePointer2, ShieldCheck, TerminalSquare } from 'lucide-react'
import { compactActivityPreview } from './activityText'
import { isVisibleActivityPart } from './activityVisibility'
import type { ActivityPart, ActivityStatus } from './activityTypes'

type IconType = ComponentType<{ size?: number; strokeWidth?: number }>
type ActivityTimelineSegment =
  | { type: 'activity'; activity: ActivityPart }
  | { type: 'command-group'; id: string; activities: ActivityPart[] }
  | { type: 'file-edit-group'; id: string; activities: ActivityPart[] }

const activityStatusLabel = (status: ActivityStatus) => {
  if (status === 'waiting_approval') return 'Waiting'
  if (status === 'approved') return 'Approved'
  if (status === 'rejected') return 'Rejected'
  if (status === 'completed') return 'Completed'
  if (status === 'failed') return 'Failed'
  if (status === 'running') return 'Running'

  return 'Pending'
}

export function ActivityTimeline({ activities, running = false }: { activities?: ActivityPart[]; running?: boolean }) {
  const [openParts, setOpenParts] = useState<Record<string, boolean>>({})
  const visibleActivities = (activities ?? []).filter(isVisibleActivityPart)
  const segments = buildActivitySegments(visibleActivities)

  if (segments.length === 0) {
    return null
  }

  return (
    <div className="activity-timeline" aria-label="Agent activity timeline">
      {segments.map((segment) => {
        if (segment.type === 'command-group') {
          const detailOpen = Boolean(openParts[segment.id])
          const waiting = running || segment.activities.some(isActivityInProgress)
          const commandCount = countExecutableCommandActivities(segment.activities)

          return (
            <div className={`activity-step activity-command-group ${waiting ? 'running' : 'completed'}`} key={segment.id}>
              <button
                className="activity-step-row activity-command-summary"
                type="button"
                disabled={waiting}
                onClick={() => {
                  if (waiting) return
                  setOpenParts((currentOpenParts) => ({
                    ...currentOpenParts,
                    [segment.id]: !currentOpenParts[segment.id],
                  }))
                }}
              >
                <TerminalSquare size={13} />
                <span className={`activity-step-text ${waiting ? 'thinking-shimmer-text' : ''}`}>
                  {waiting ? 'Thinking...' : `Ran ${formatCommandCount(commandCount)}`}
                </span>
                {!waiting ? <ChevronDown size={12} className={detailOpen ? 'open' : ''} /> : null}
              </button>
              {detailOpen && !waiting ? <CommandGroupDetailPanel activities={segment.activities} /> : null}
            </div>
          )
        }

        if (segment.type === 'file-edit-group') {
          const waiting = running || segment.activities.some(isActivityInProgress)
          const fileEdits = fileEditsFromActivities(segment.activities)
          const totals = fileEditTotals(fileEdits)

          return (
            <div className={`activity-step activity-file-edit-group ${waiting ? 'running' : 'completed'}`} key={segment.id}>
              <div className="activity-step-row activity-file-edit-summary">
                <FilePenLine size={13} />
                <span className="activity-step-text">
                  {waiting ? `Editing ${formatFileCount(fileEdits.length)}` : `${formatFileCount(fileEdits.length)} edited`}
                </span>
                {!waiting && totals.changed ? (
                  <span className="activity-file-edit-total">
                    <span className="addition">+{totals.addedLines}</span>
                    <span className="deletion">-{totals.removedLines}</span>
                  </span>
                ) : null}
              </div>
              <div className="activity-file-edit-list" aria-label="Edited files">
                {fileEdits.map((fileEdit) => (
                  <div className="activity-file-edit-item" key={fileEdit.path}>
                    <span className="activity-file-edit-path">{fileEdit.path}</span>
                    {!waiting ? (
                      <span className="activity-file-edit-stat">
                        <span className="addition">+{fileEdit.addedLines}</span>
                        <span className="deletion">-{fileEdit.removedLines}</span>
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )
        }

        const activityPart = segment.activity
        const Icon = compactActivityIcon(activityPart)
        const detailOpen = Boolean(openParts[activityPart.id])
        const hasDetail = Boolean(
          activityPart.detail || activityPart.inputPreview || activityPart.outputPreview || activityPart.toolCallId || activityPart.approvalId,
        )

        return (
          <div className={`activity-step ${activityPart.status}`} key={activityPart.id}>
            <button
              className="activity-step-row"
              type="button"
              disabled={!hasDetail}
              onClick={() => {
                if (!hasDetail) return
                setOpenParts((currentOpenParts) => ({
                  ...currentOpenParts,
                  [activityPart.id]: !currentOpenParts[activityPart.id],
                }))
              }}
            >
              <Icon size={13} />
              <span className="activity-step-text">{activityStepLine(activityPart)}</span>
              {hasDetail ? <ChevronDown size={12} className={detailOpen ? 'open' : ''} /> : null}
            </button>
            {detailOpen ? <ActivityDetailPanel activityPart={activityPart} /> : null}
          </div>
        )
      })}
    </div>
  )
}

const buildActivitySegments = (activities: ActivityPart[]): ActivityTimelineSegment[] => {
  const segments: ActivityTimelineSegment[] = []
  let commandGroup: ActivityPart[] = []
  let fileEditGroup: ActivityPart[] = []

  const flushCommandGroup = () => {
    if (!commandGroup.length) return

    if (commandGroup.some(isExecutableCommandActivity)) {
      segments.push({
        type: 'command-group',
        id: createCommandGroupId(commandGroup),
        activities: commandGroup,
      })
    } else {
      segments.push(...commandGroup.map((activity) => ({ type: 'activity' as const, activity })))
    }

    commandGroup = []
  }

  const flushFileEditGroup = () => {
    if (!fileEditGroup.length) return
    segments.push({
      type: 'file-edit-group',
      id: createFileEditGroupId(fileEditGroup),
      activities: fileEditGroup,
    })
    fileEditGroup = []
  }

  for (const activity of activities) {
    if (activity.kind === 'file_edit') {
      flushCommandGroup()
      fileEditGroup.push(activity)
      continue
    }

    if (isCommandGroupActivity(activity)) {
      flushFileEditGroup()
      commandGroup.push(activity)
      continue
    }

    flushCommandGroup()
    flushFileEditGroup()
    segments.push({ type: 'activity', activity })
  }

  flushCommandGroup()
  flushFileEditGroup()

  return segments
}

const isCommandActivity = (activityPart: ActivityPart) =>
  activityPart.kind === 'tool' || activityPart.kind === 'gui'

const isExecutableCommandActivity = isCommandActivity

const isCommandGroupActivity = (activityPart: ActivityPart) =>
  isExecutableCommandActivity(activityPart) || activityPart.kind === 'approval'

const countExecutableCommandActivities = (activities: ActivityPart[]) =>
  activities.filter(isExecutableCommandActivity).length

const isActivityInProgress = (activityPart: ActivityPart) =>
  activityPart.status === 'running' || activityPart.status === 'pending' || activityPart.status === 'waiting_approval'

const createCommandGroupId = (activities: ActivityPart[]) => {
  const first = activities[0]?.id ?? 'start'
  const last = activities[activities.length - 1]?.id ?? 'end'

  return `command-group:${activities.length}:${first}:${last}`
}

const createFileEditGroupId = (activities: ActivityPart[]) => {
  const first = activities[0]?.id ?? 'start'
  const last = activities[activities.length - 1]?.id ?? 'end'

  return `file-edit-group:${activities.length}:${first}:${last}`
}

const fileEditsFromActivities = (activities: ActivityPart[]) => {
  const byPath = new Map<string, NonNullable<ActivityPart['fileEdits']>[number]>()

  for (const activity of activities) {
    for (const fileEdit of activity.fileEdits ?? []) {
      byPath.set(fileEdit.path, fileEdit)
    }
  }

  return [...byPath.values()]
}

const fileEditTotals = (fileEdits: ReturnType<typeof fileEditsFromActivities>) => {
  const totals = fileEdits.reduce(
    (current, fileEdit) => ({
      addedLines: current.addedLines + fileEdit.addedLines,
      removedLines: current.removedLines + fileEdit.removedLines,
    }),
    { addedLines: 0, removedLines: 0 },
  )

  return {
    ...totals,
    changed: totals.addedLines > 0 || totals.removedLines > 0,
  }
}

const formatFileCount = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`

const formatCommandCount = (count: number) => `${count} ${count === 1 ? 'command' : 'commands'}`

const compactActivityIcon = (activityPart: ActivityPart): IconType => {
  if (activityPart.kind === 'approval') return ShieldCheck
  if (activityPart.kind === 'file_edit') return FilePenLine
  if (activityPart.kind === 'gui') return MousePointer2
  if (activityPart.kind === 'error') return AlertTriangle
  return TerminalSquare
}

const activityStepLine = (activityPart: ActivityPart) => {
  const subject = activitySubject(activityPart)
  const preview = activityPart.kind === 'tool' || activityPart.kind === 'gui'
    ? compactActivityPreview(activityPart.inputPreview ?? activityPart.outputPreview ?? activityPart.summary, 82)
    : compactActivityPreview(activityPart.summary, 82)
  const line = [activityVerb(activityPart), subject].filter(Boolean).join(' ')

  return preview && preview !== subject ? `${line} - ${preview}` : line
}

const activityVerb = (activityPart: ActivityPart) => {
  if (activityPart.kind === 'approval') {
    if (activityPart.status === 'waiting_approval') return 'Waiting approval'
    if (activityPart.status === 'rejected') return 'Rejected'
    return 'Approved'
  }

  if (activityPart.kind === 'error') return 'Failed'
  if (activityPart.status === 'running' || activityPart.status === 'pending') return 'Running'
  if (activityPart.status === 'failed' || activityPart.status === 'rejected') return 'Failed'

  return 'Ran'
}

const activitySubject = (activityPart: ActivityPart) => {
  if (activityPart.kind === 'approval') {
    return cleanActivityTitle(activityPart.title).replace(/^Waiting for approval:?\s*/i, '') || 'Tool request'
  }

  if (activityPart.kind === 'error') {
    return compactActivityPreview(activityPart.summary || activityPart.title, 80) ?? 'Task'
  }

  const cleanTitle = cleanActivityTitle(activityPart.title)
  const toolName = cleanTitle
    .replace(/^Running\s+/i, '')
    .replace(/\s+(result|completed|failed)$/i, '')
    .trim()

  return toolName || 'Tool'
}

const cleanActivityTitle = (title: string) => title.replace(/[_-]+/g, ' ').trim()

function ActivityDetailPanel({ activityPart }: { activityPart: ActivityPart }) {
  return (
    <div className="activity-detail-panel">
      <div className="activity-detail-title">{activityPart.title}</div>
      {activityPart.inputPreview ? (
        <pre>
          <code>{activityPart.inputPreview}</code>
        </pre>
      ) : null}
      {activityPart.outputPreview ? (
        <pre>
          <code>{activityPart.outputPreview}</code>
        </pre>
      ) : null}
      {activityPart.detail ? (
        <pre>
          <code>{activityPart.detail}</code>
        </pre>
      ) : null}
      <div className={`activity-detail-result ${activityPart.status}`}>{activityStatusLabel(activityPart.status)}</div>
    </div>
  )
}

function CommandGroupDetailPanel({ activities }: { activities: ActivityPart[] }) {
  return (
    <div className="activity-command-list" aria-label="Command details">
      {activities.map((activityPart) => (
        <div className={`activity-command-item ${activityPart.status}`} key={activityPart.id}>
          <span>{commandActivityLine(activityPart)}</span>
        </div>
      ))}
    </div>
  )
}

const commandActivityLine = (activityPart: ActivityPart) => {
  const subject = activitySubject(activityPart)
  const preview = compactActivityPreview(activityPart.inputPreview ?? activityPart.outputPreview ?? activityPart.summary, 96)
  const line = `${commandActivityVerb(activityPart)} ${subject}`

  return preview && preview !== subject ? `${line} - ${preview}` : line
}

const commandActivityVerb = (activityPart: ActivityPart) => {
  if (activityPart.kind === 'approval') {
    if (activityPart.status === 'waiting_approval') return 'Waiting approval'
    if (activityPart.status === 'rejected') return 'Rejected'
    return 'Approved'
  }

  if (activityPart.status === 'running' || activityPart.status === 'pending') return 'Running'
  if (activityPart.status === 'failed' || activityPart.status === 'rejected') return 'Failed'

  return 'Ran'
}
