import type { ComponentType } from 'react'
import { useState } from 'react'
import { AlertTriangle, ChevronDown, MousePointer2, ShieldCheck, TerminalSquare } from 'lucide-react'
import { compactActivityPreview } from './activityText'
import { isVisibleActivityPart } from './activityVisibility'
import type { ActivityPart, ActivityStatus } from './activityTypes'

type IconType = ComponentType<{ size?: number; strokeWidth?: number }>

const activityStatusLabel = (status: ActivityStatus) => {
  if (status === 'waiting_approval') return 'Waiting'
  if (status === 'approved') return 'Approved'
  if (status === 'rejected') return 'Rejected'
  if (status === 'completed') return 'Completed'
  if (status === 'failed') return 'Failed'
  if (status === 'running') return 'Running'

  return 'Pending'
}

export function ActivityTimeline({ activities }: { activities?: ActivityPart[] }) {
  const [openParts, setOpenParts] = useState<Record<string, boolean>>({})
  const visibleActivities = (activities ?? []).filter(isVisibleActivityPart)

  if (visibleActivities.length === 0) {
    return null
  }

  return (
    <div className="activity-timeline" aria-label="Agent activity timeline">
      {visibleActivities.map((activityPart) => {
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

const compactActivityIcon = (activityPart: ActivityPart): IconType => {
  if (activityPart.kind === 'approval') return ShieldCheck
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
