import type { UiMessagePart } from '../../backendApi'
import type { ActivityPart, AssistantTimelinePart } from '../activity/activityTypes'

export type ChatMessage = {
  id: number
  role: 'user' | 'assistant'
  text: string
  time: string
  runId?: string
  turnId?: string
  parts?: UiMessagePart[]
  attachments?: MessageAttachment[]
  activities?: ActivityPart[]
  timelineParts?: AssistantTimelinePart[]
  streaming?: boolean
}

export type MessageAttachment = {
  id: string
  name: string
  size: number
  mimeType: string
  previewUrl?: string
  dataUrl?: string
  mediaId?: string
  path?: string
}

export type SmoothWriterState = {
  queue: string
  timer: number | null
  completed: boolean
  pendingActivities: ActivityPart[]
}

export type ComposerSendPayload = {
  message: string
  approvalMode: string
  modelId?: string
  goalId?: string
  parts?: UiMessagePart[]
  attachments?: MessageAttachment[]
}

export type AttachedGoal = {
  goalId?: string
  threadId?: string
  text: string
  paused: boolean
  progressPercent?: number
  status?: string
  tokenBudget?: number
  tokensUsed?: number
  timeUsedSeconds?: number
}

export type PendingApprovalStatus = 'pending' | 'submitting' | 'approved' | 'rejected' | 'failed'

export type PendingApprovalItem = {
  id: string
  threadId?: string
  toolName: string
  reason?: string
  risk?: string
  safety?: string
  sandboxMode?: string
  approvalPolicy?: string
  inputPreview?: string
  createdAtMs?: number
  status: PendingApprovalStatus
  error?: string
}
