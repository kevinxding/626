import type {
  AgentRunEvent,
  ApprovalDecision,
  ApprovalDecisionResult,
  CompactConversationResult,
  PendingApprovalSummary,
  SendMessageInput,
  SendMessageResult,
  UiChatMessage,
} from './types'
import { asArray, asNumber, asString, isRecord, jsonRequest, type AnyRecord, unwrapData, unwrapOkRecord } from './core'
import { normalizeMessage } from './messages'

export async function loadConversationMessages(conversationId?: string): Promise<UiChatMessage[] | undefined> {
  if (!conversationId) {
    return undefined
  }

  const response = await jsonRequest<unknown>(`/api/conversations/${encodeURIComponent(conversationId)}/messages`)
  const data = unwrapData(response)
  const rows = asArray(isRecord(data) ? data.messages : data)
    .map(normalizeMessage)
    .filter((message): message is UiChatMessage => Boolean(message))

  return rows.length > 0 ? rows : undefined
}

export async function loadConversationEvents(conversationId?: string): Promise<AgentRunEvent[] | undefined> {
  if (!conversationId) {
    return undefined
  }

  const threadResponse = await jsonRequest<unknown>(`/api/threads/${encodeURIComponent(conversationId)}`)
  const threadData = unwrapData(threadResponse)
  const events = asArray(isRecord(threadData) ? threadData.events : undefined)
    .filter((event): event is AgentRunEvent => isRecord(event))

  return events.length > 0 ? events : undefined
}

export async function sendConversationMessage(input: SendMessageInput): Promise<SendMessageResult | undefined> {
  const approvalFields = approvalRequestFields(input.approvalMode)
  const response = await jsonRequest<unknown>(`/api/conversations/${encodeURIComponent(input.conversationId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      text: input.text,
      parts: input.parts,
      ...approvalFields,
      modelId: input.modelId,
      goalId: input.goalId,
      stream: true,
    }),
  })
  const data = unwrapData(response)

  if (isRecord(data)) {
    return {
      runId: asString(data.runId) ?? (isRecord(data.run) ? asString(data.run.id) ?? asString(data.run.runId) : undefined),
      threadId: asString(data.threadId) ?? asString(data.conversationId),
      userMessage: normalizeMessage(data.userMessage),
      assistantMessage: normalizeMessage(data.assistantMessage),
      finalText: asString(data.finalText) ?? asString(data.text) ?? asString(data.assistantText),
    }
  }

  return undefined
}

export async function compactConversation(
  conversationId: string,
  input: { modelId?: string } = {},
): Promise<CompactConversationResult | undefined> {
  const response = await jsonRequest<unknown>(`/api/conversations/${encodeURIComponent(conversationId)}/compact`, {
    method: 'POST',
    body: JSON.stringify({
      modelId: input.modelId,
    }),
  })
  const data = unwrapData(response)

  if (!isRecord(data)) {
    return undefined
  }

  const compaction = isRecord(data.compaction) ? data.compaction : undefined

  return {
    ok: data.ok === undefined ? true : data.ok === true,
    threadId: asString(data.threadId),
    compaction: compaction
      ? {
          compactionId: asString(compaction.compactionId),
          status: asString(compaction.status),
          trigger: asString(compaction.trigger),
          reason: asString(compaction.reason),
          phase: asString(compaction.phase),
          windowId: asNumber(compaction.windowId),
          coveredMessageCount: asNumber(compaction.coveredMessageCount),
          retainedMessageCount: asNumber(compaction.retainedMessageCount),
          replacementMessageCount: asNumber(compaction.replacementMessageCount),
          retainedUserMessageCount: asNumber(compaction.retainedUserMessageCount),
          summaryChars: asNumber(compaction.summaryChars),
          inputEstimatedChars: asNumber(compaction.inputEstimatedChars),
        }
      : undefined,
  }
}

export async function stopRun(runId: string): Promise<boolean> {
  const response = await jsonRequest<unknown>(`/api/runs/${encodeURIComponent(runId)}/stop`, {
    method: 'POST',
  })
  const data = unwrapData(response)

  return isRecord(data) && data.ok === true
}

function approvalRequestFields(approvalMode?: string) {
  const normalized = normalizeApprovalMode(approvalMode)

  if (normalized === 'auto_review') {
    return {
      approvalMode: 'auto_review',
      approvalPolicy: 'on-request',
      approvalsReviewer: 'auto_review',
      sandboxMode: 'workspace-write',
    }
  }

  if (normalized === 'full_access') {
    return {
      approvalMode: 'full_access',
      approvalPolicy: 'never',
      approvalsReviewer: 'user',
      sandboxMode: 'danger-full-access',
    }
  }

  return {
    approvalMode: 'request_approval',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    sandboxMode: 'workspace-write',
  }
}

function normalizeApprovalMode(approvalMode?: string) {
  const mode = approvalMode?.trim() ?? ''
  const normalized = mode.toLowerCase().replace(/[\s_]+/g, '-')

  if (['auto-review', 'auto-approve', 'auto'].includes(normalized)) {
    return 'auto_review'
  }

  if (['full-access', 'danger-full-access', 'full', 'trusted'].includes(normalized)) {
    return 'full_access'
  }

  return 'request_approval'
}
export function streamRun(
  threadId: string,
  runId: string | undefined,
  handlers: {
    onDelta: (delta: string) => void
    onEvent?: (event: AgentRunEvent) => void
    onDone: () => void
    onError: (message?: string) => void
  },
) {
  try {
    const eventUrl = `/api/events?threadId=${encodeURIComponent(threadId)}${runId ? `&runId=${encodeURIComponent(runId)}` : ''}`
    const source = new EventSource(eventUrl)
    const seenEventIds = new Set<string>()

    const closeDone = () => {
      handlers.onDone()
      source.close()
    }

    const closeError = (message?: string) => {
      handlers.onError(message)
      source.close()
    }

    const matchesRun = (payload: AnyRecord) => {
      if (!runId) {
        return true
      }

      const payloadRunId = asString(payload.runId)

      return !payloadRunId || payloadRunId === runId
    }

    const handleMessage = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(event.data) as unknown

        if (!isRecord(payload)) {
          return
        }

        if (!matchesRun(payload)) {
          return
        }


        const eventId = asString(payload.id)
        if (eventId) {
          if (seenEventIds.has(eventId)) {
            return
          }
          seenEventIds.add(eventId)
        }

        const type = asString(payload.type) ?? asString(payload.event)
        const delta = asString(payload.delta)

        if (type && type !== 'agent_message_delta') {
          handlers.onEvent?.(payload)
        }

        if (type === 'agent_message_delta' && delta) {
          handlers.onDelta(delta)
        }

        if (type && ['run_completed', 'turn_completed', 'web_chat_completed', 'web_goal_completed'].includes(type)) {
          closeDone()
        }

        if (type && ['run_failed', 'turn_failed', 'web_chat_failed', 'web_goal_failed'].includes(type)) {
          closeError(asString(payload.error) ?? asString(payload.message))
        }
      } catch {
        closeError('Run event stream returned invalid JSON.')
      }
    }

    source.onmessage = handleMessage
    source.addEventListener('agent_event', handleMessage as EventListener)
    source.addEventListener('approval_pending', handleMessage as EventListener)
    source.addEventListener('approval_answered', handleMessage as EventListener)
    source.addEventListener('web_chat_completed', handleMessage as EventListener)
    source.addEventListener('web_chat_failed', handleMessage as EventListener)
    source.addEventListener('web_goal_completed', handleMessage as EventListener)
    source.addEventListener('web_goal_failed', handleMessage as EventListener)
    source.onerror = () => {
      closeError()
    }

    return () => source.close()
  } catch {
    handlers.onError()
    return () => {}
  }
}

export async function resolveApproval(
  approvalId: string,
  decision: ApprovalDecision,
): Promise<ApprovalDecisionResult | undefined> {
  const response = await jsonRequest<unknown>(`/api/approval/${encodeURIComponent(approvalId)}`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  })
  const data = unwrapOkRecord(response)

  if (!data) {
    return undefined
  }

  return {
    ok: data.ok === true,
    approvalId: asString(data.approvalId) ?? approvalId,
    decision: data.decision === 'approve_once' || data.decision === 'approve_always' || data.decision === 'reject'
      ? data.decision
      : decision,
  }
}

export async function loadPendingApprovals(): Promise<PendingApprovalSummary[] | undefined> {
  const response = await jsonRequest<unknown>('/api/mission-control/approvals')
  const data = unwrapOkRecord(response)
  const pending = isRecord(data?.data) ? data.data.pending : data?.pending

  if (!Array.isArray(pending)) {
    return undefined
  }

  return pending
    .map((item): PendingApprovalSummary | undefined => {
      if (!isRecord(item)) {
        return undefined
      }

      const approvalId = asString(item.approvalId) ?? asString(item.id)

      return approvalId ? { approvalId } : undefined
    })
    .filter((item): item is PendingApprovalSummary => Boolean(item))
}
