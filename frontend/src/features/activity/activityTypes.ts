export type ActivityKind = 'turn' | 'context' | 'model' | 'tool' | 'approval' | 'gui' | 'file_edit' | 'result' | 'error'

export type ActivityStatus = 'pending' | 'running' | 'waiting_approval' | 'approved' | 'rejected' | 'completed' | 'failed'

export type ActivityPart = {
  id: string
  kind: ActivityKind
  status: ActivityStatus
  title: string
  summary: string
  detail?: string
  toolCallId?: string
  approvalId?: string
  startedAtMs?: number
  completedAtMs?: number
  inputPreview?: string
  outputPreview?: string
  fileEdits?: ActivityFileEdit[]
}

export type ActivityFileEdit = {
  path: string
  addedLines: number
  removedLines: number
  created?: boolean
}

export type AssistantTimelinePart =
  | {
      id: string
      type: 'text'
      text: string
    }
  | {
      id: string
      type: 'activity'
      activity: ActivityPart
    }
