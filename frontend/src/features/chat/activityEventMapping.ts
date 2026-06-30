import type { AgentRunEvent, UiGoalSummary } from '../../backendApi'
import { compactActivityPreview } from '../activity/activityText'
import type { ActivityFileEdit, ActivityPart, ActivityStatus, AssistantTimelinePart } from '../activity/activityTypes'
import { isVisibleActivityPart } from '../activity/activityVisibility'
import { createContextUsage, DEFAULT_CONTEXT_CHARS_PER_TOKEN, type ContextUsage } from '../context/contextUsage'
import { assistantThinkingText } from './chatRuntime'
import type { ChatMessage, PendingApprovalItem } from './chatTypes'

const isAgentEventRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const agentEventRecord = (event: AgentRunEvent, key: string): Record<string, unknown> | undefined => {
  const value = event[key]

  return isAgentEventRecord(value) ? value : undefined
}

export const agentEventString = (source: Record<string, unknown> | undefined, key: string): string | undefined => {
  const value = source?.[key]

  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

const agentEventNumber = (source: Record<string, unknown> | undefined, key: string): number | undefined => {
  const value = source?.[key]

  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

const previewEventValue = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    return value.trim() || undefined
  }

  if (value === undefined || value === null) {
    return undefined
  }

  try {
    return JSON.stringify(value, null, 2).slice(0, 900)
  } catch {
    return String(value).slice(0, 900)
  }
}

export const getAgentRunEventType = (event: AgentRunEvent) =>
  agentEventString(event, 'type') ?? agentEventString(event, 'event')

export const getApprovalEventId = (event: AgentRunEvent) => {
  const request = agentEventRecord(event, 'request')

  return agentEventString(event, 'approvalId') ?? agentEventString(request, 'approvalId') ?? agentEventString(event, 'id')
}

export const normalizePendingApproval = (event: AgentRunEvent): PendingApprovalItem | null => {
  const type = getAgentRunEventType(event)
  if (type !== 'approval_pending' && type !== 'approval_requested') {
    return null
  }

  const request = agentEventRecord(event, 'request')
  const approvalId = getApprovalEventId(event)

  if (!approvalId) {
    return null
  }

  const inputPreview =
    previewEventValue(request?.input) ??
    previewEventValue(request?.arguments) ??
    previewEventValue(request?.command) ??
    previewEventValue(request?.preview)

  return {
    id: approvalId,
    threadId: agentEventString(event, 'threadId') ?? agentEventString(request, 'threadId'),
    toolName:
      agentEventString(request, 'toolName') ??
      agentEventString(request, 'tool') ??
      agentEventString(event, 'toolName') ??
      agentEventString(event, 'tool') ??
      'tool',
    reason: agentEventString(request, 'reason') ?? agentEventString(event, 'reason'),
    risk: agentEventString(request, 'risk') ?? agentEventString(event, 'risk'),
    safety: agentEventString(request, 'safety') ?? agentEventString(event, 'safety'),
    sandboxMode: agentEventString(request, 'sandboxMode') ?? agentEventString(event, 'sandboxMode'),
    approvalPolicy: agentEventString(request, 'approvalPolicy') ?? agentEventString(event, 'approvalPolicy'),
    inputPreview,
    createdAtMs: agentEventNumber(event, 'createdAtMs') ?? agentEventNumber(request, 'createdAtMs'),
    status: 'pending',
  }
}

const agentEventBoolean = (source: Record<string, unknown> | undefined, key: string): boolean | undefined => {
  const value = source?.[key]

  return typeof value === 'boolean' ? value : undefined
}

const agentEventArray = (source: Record<string, unknown> | undefined, key: string): unknown[] | undefined => {
  const value = source?.[key]

  return Array.isArray(value) ? value : undefined
}

const fileEditToolNames = new Set(['apply_patch', 'file_write', 'notebook_edit'])

const isFileEditToolName = (toolName: string | undefined) =>
  Boolean(toolName && fileEditToolNames.has(toolName))

const normalizeFileEdit = (value: unknown): ActivityFileEdit | undefined => {
  if (!isAgentEventRecord(value)) {
    return undefined
  }

  const path = agentEventString(value, 'path')
  const addedLines = agentEventNumber(value, 'addedLines')
  const removedLines = agentEventNumber(value, 'removedLines')

  if (!path || addedLines === undefined || removedLines === undefined) {
    return undefined
  }

  return {
    path,
    addedLines,
    removedLines,
    created: agentEventBoolean(value, 'created'),
  }
}

const eventFileEdits = (event: AgentRunEvent): ActivityFileEdit[] | undefined => {
  const metadata = agentEventRecord(event, 'metadata')
  const edits = agentEventArray(metadata, 'fileEdits')
    ?.map(normalizeFileEdit)
    .filter((edit): edit is ActivityFileEdit => Boolean(edit))

  return edits?.length ? edits : undefined
}

const startedFileEdits = (event: AgentRunEvent, toolName: string | undefined): ActivityFileEdit[] | undefined => {
  if (!isFileEditToolName(toolName)) {
    return undefined
  }

  const input = agentEventRecord(event, 'input')
  const path = agentEventString(input, 'path')

  return path ? [{ path, addedLines: 0, removedLines: 0 }] : undefined
}

const activityTime = (event: AgentRunEvent) => agentEventNumber(event, 'createdAtMs') ?? Date.now()

const activityRunScope = (event: AgentRunEvent) =>
  agentEventString(event, 'runId') ?? agentEventString(event, 'sessionId') ?? agentEventString(event, 'turnId') ?? 'live'

export const eventRunId = (event: AgentRunEvent) => agentEventString(event, 'runId')
export const eventTurnId = (event: AgentRunEvent) => agentEventString(event, 'turnId')

const activityDetail = (event: AgentRunEvent, keys: string[]) => {
  const details = keys.flatMap((key) => {
    const value = event[key]
    const preview = previewEventValue(value)

    return preview ? [`${key}: ${preview}`] : []
  })

  return details.length > 0 ? details.join('\n') : undefined
}

const usageTotalTokens = (usage: Record<string, unknown> | undefined) => {
  const directTotal =
    agentEventNumber(usage, 'total_tokens') ??
    agentEventNumber(usage, 'totalTokens') ??
    agentEventNumber(usage, 'total') ??
    agentEventNumber(usage, 'total_token_count')

  if (directTotal !== undefined) {
    return directTotal
  }

  const inputTokens =
    agentEventNumber(usage, 'input_tokens') ??
    agentEventNumber(usage, 'inputTokens') ??
    agentEventNumber(usage, 'prompt_tokens') ??
    agentEventNumber(usage, 'promptTokens')
  const outputTokens =
    agentEventNumber(usage, 'output_tokens') ??
    agentEventNumber(usage, 'outputTokens') ??
    agentEventNumber(usage, 'completion_tokens') ??
    agentEventNumber(usage, 'completionTokens')

  return inputTokens !== undefined || outputTokens !== undefined ? (inputTokens ?? 0) + (outputTokens ?? 0) : undefined
}

const usageContextWindowTokens = (usage: Record<string, unknown> | undefined) =>
  agentEventNumber(usage, 'contextWindowTokens') ??
  agentEventNumber(usage, 'context_window_tokens') ??
  agentEventNumber(usage, 'model_context_window')

export const extractContextUsageFromEvent = (
  event: AgentRunEvent,
  currentUsage: ContextUsage | undefined,
): ContextUsage | undefined => {
  const tokenBudget = agentEventRecord(event, 'tokenBudget')
  const createdAtMs = activityTime(event)

  if (tokenBudget && agentEventBoolean(tokenBudget, 'enabled') !== false) {
    const contextWindowTokens = agentEventNumber(tokenBudget, 'contextWindowTokens') ?? currentUsage?.totalTokens
    const maxInputTokens = agentEventNumber(tokenBudget, 'maxInputTokens')
    const reserveOutputTokens = agentEventNumber(tokenBudget, 'reserveOutputTokens')
    const estimatedTokensLeft = agentEventNumber(tokenBudget, 'estimatedTokensLeft')
    const estimatedInputTokens =
      agentEventNumber(tokenBudget, 'estimatedInputTokens') ??
      (maxInputTokens !== undefined && estimatedTokensLeft !== undefined ? maxInputTokens - estimatedTokensLeft : undefined)
    const totalTokens =
      contextWindowTokens ??
      (maxInputTokens !== undefined && reserveOutputTokens !== undefined ? maxInputTokens + reserveOutputTokens : undefined)

    return createContextUsage({
      usedTokens: estimatedInputTokens,
      totalTokens,
      estimated: true,
      source: 'token_budget',
      updatedAtMs: createdAtMs,
    })
  }

  const usage = agentEventRecord(event, 'usage')
  const totalUsageTokens = usageTotalTokens(usage)

  if (totalUsageTokens !== undefined) {
    return createContextUsage({
      usedTokens: totalUsageTokens,
      totalTokens: usageContextWindowTokens(usage) ?? currentUsage?.totalTokens,
      estimated: false,
      source: 'model_usage',
      updatedAtMs: createdAtMs,
    })
  }

  if (getAgentRunEventType(event) === 'context_built') {
    const estimatedChars = agentEventNumber(event, 'estimatedChars')
    const maxContextChars = agentEventNumber(event, 'maxContextChars')

    if (estimatedChars !== undefined || maxContextChars !== undefined) {
      return createContextUsage({
        usedTokens: estimatedChars !== undefined ? Math.ceil(estimatedChars / DEFAULT_CONTEXT_CHARS_PER_TOKEN) : undefined,
        totalTokens: maxContextChars !== undefined ? Math.ceil(maxContextChars / DEFAULT_CONTEXT_CHARS_PER_TOKEN) : currentUsage?.totalTokens,
        estimated: true,
        source: 'char_estimate',
        updatedAtMs: createdAtMs,
      })
    }
  }

  return undefined
}

export const deriveContextUsageFromEvents = (events: AgentRunEvent[] | undefined) =>
  (events ?? []).reduce<ContextUsage | undefined>((usage, event) => extractContextUsageFromEvent(event, usage) ?? usage, undefined)

const getToolEventId = (event: AgentRunEvent) =>
  agentEventString(event, 'toolUseId') ??
  agentEventString(event, 'toolCallId') ??
  agentEventString(event, 'callId') ??
  agentEventString(event, 'id')

const getToolEventName = (event: AgentRunEvent) =>
  agentEventString(event, 'toolName') ??
  agentEventString(event, 'tool') ??
  agentEventString(event, 'name') ??
  'tool'

const getApprovalStatus = (event: AgentRunEvent): ActivityStatus => {
  const decision = agentEventString(event, 'decision')
  const approved = agentEventBoolean(event, 'approved')

  if (decision === 'reject' || approved === false) return 'rejected'
  return 'approved'
}

export const normalizeGoalEventSummary = (event: AgentRunEvent): UiGoalSummary | undefined => {
  const goal = agentEventRecord(event, 'goal')
  if (!goal) return undefined
  const id = agentEventString(goal, 'goalId') ?? agentEventString(goal, 'id') ?? agentEventString(goal, 'threadId')
  const objective = agentEventString(goal, 'objective') ?? agentEventString(goal, 'title')
  const title = agentEventString(goal, 'title') ?? objective ?? id
  if (!id || !objective || !title) return undefined
  const rawStatus = agentEventString(goal, 'status') ?? 'active'
  const status =
    rawStatus === 'paused' || rawStatus === 'blocked' || rawStatus === 'usageLimited' || rawStatus === 'budgetLimited' || rawStatus === 'complete'
      ? rawStatus
      : rawStatus === 'usage_limited'
        ? 'usageLimited'
        : rawStatus === 'budget_limited'
          ? 'budgetLimited'
          : rawStatus === 'completed'
            ? 'complete'
            : 'active'

  return {
    id,
    goalId: agentEventString(goal, 'goalId') ?? id,
    threadId: agentEventString(goal, 'threadId'),
    title,
    objective,
    status,
    tokenBudget: agentEventNumber(goal, 'tokenBudget'),
    tokensUsed: agentEventNumber(goal, 'tokensUsed'),
    timeUsedSeconds: agentEventNumber(goal, 'timeUsedSeconds'),
    progressPercent: agentEventNumber(goal, 'progressPercent') ?? 0,
    requirementCount: agentEventNumber(goal, 'requirementCount') ?? 0,
    completedRequirementCount: agentEventNumber(goal, 'completedRequirementCount') ?? 0,
    blockerCount: agentEventNumber(goal, 'blockerCount') ?? 0,
    updatedAtMs: agentEventNumber(goal, 'updatedAtMs'),
  }
}

export const normalizeActivityPart = (event: AgentRunEvent, sequence: number): ActivityPart | null => {
  const type = getAgentRunEventType(event)
  const createdAtMs = activityTime(event)
  const scope = activityRunScope(event)
  const fallbackId = `${scope}:${type ?? 'event'}:${sequence}`

  if (type === 'turn_started') {
    return {
      id: `turn:${agentEventString(event, 'turnId') ?? scope}`,
      kind: 'turn',
      status: 'running',
      title: 'Turn started',
      summary: compactActivityPreview(agentEventString(event, 'promptPreview')) ?? 'The agent started this turn.',
      startedAtMs: createdAtMs,
    }
  }

  if (type === 'turn_completed') {
    return {
      id: `turn:${agentEventString(event, 'turnId') ?? scope}`,
      kind: 'turn',
      status: 'completed',
      title: 'Turn completed',
      summary: agentEventNumber(event, 'durationMs') !== undefined ? `${(agentEventNumber(event, 'durationMs')! / 1000).toFixed(1)}s` : 'The turn completed.',
      completedAtMs: createdAtMs,
      outputPreview: compactActivityPreview(agentEventString(event, 'finalTextPreview')),
    }
  }

  if (type === 'turn_failed' || type === 'run_failed' || type === 'web_chat_failed' || type === 'web_goal_failed') {
    return {
      id: `error:${scope}:${sequence}`,
      kind: 'error',
      status: 'failed',
      title: type === 'turn_failed' ? 'Turn failed' : 'Run failed',
      summary: compactActivityPreview(agentEventString(event, 'message') ?? agentEventString(event, 'error')) ?? 'The run failed.',
      detail: activityDetail(event, ['message', 'error', 'durationMs']),
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'context_built') {
    const retained = agentEventNumber(event, 'retainedMessageCount')
    const source = agentEventNumber(event, 'sourceMessageCount')

    return {
      id: `context:${agentEventString(event, 'turnId') ?? scope}`,
      kind: 'context',
      status: 'completed',
      title: 'Built context',
      summary: retained !== undefined && source !== undefined ? `retained ${retained} / ${source}` : 'Context was prepared.',
      detail: activityDetail(event, [
        'sourceMessageCount',
        'retainedMessageCount',
        'droppedMessageCount',
        'estimatedChars',
        'maxContextChars',
        'compactionSummaryIncluded',
      ]),
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'model_request_started') {
    const provider = agentEventString(event, 'provider')
    const model = agentEventString(event, 'model')
    const round = agentEventNumber(event, 'round')

    return {
      id: `model:${scope}:${round ?? 'request'}`,
      kind: 'model',
      status: 'running',
      title: 'Calling model',
      summary: [provider, model].filter(Boolean).join(' - ') || 'Model request started.',
      detail: activityDetail(event, ['provider', 'model', 'round', 'toolCount']),
      startedAtMs: createdAtMs,
    }
  }

  if (type === 'model_response_completed') {
    const provider = agentEventString(event, 'provider')
    const model = agentEventString(event, 'model')
    const round = agentEventNumber(event, 'round')
    const toolCalls = agentEventArray(event, 'toolCalls') ?? []

    return {
      id: `model:${scope}:${round ?? 'request'}`,
      kind: 'model',
      status: 'completed',
      title: 'Model response completed',
      summary: toolCalls.length > 0 ? `requested ${toolCalls.length} tool call(s)` : ([provider, model].filter(Boolean).join(' - ') || 'Model response completed.'),
      detail: activityDetail(event, ['textPreview', 'toolCalls', 'usage']),
      outputPreview: compactActivityPreview(agentEventString(event, 'textPreview')),
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'tool_call_started') {
    const toolCallId = getToolEventId(event)
    const toolName = getToolEventName(event)
    const fileEdits = startedFileEdits(event, toolName)

    return {
      id: `tool:${toolCallId ?? fallbackId}`,
      kind: fileEdits ? 'file_edit' : 'tool',
      status: 'running',
      title: fileEdits ? 'Editing files' : `Running ${toolName}`,
      summary: compactActivityPreview(previewEventValue(event.input)) ?? 'Tool call started.',
      detail: activityDetail(event, ['toolName', 'safety', 'input']),
      toolCallId,
      inputPreview: compactActivityPreview(previewEventValue(event.input), 260),
      fileEdits,
      startedAtMs: createdAtMs,
    }
  }

  if (type === 'tool_result') {
    const toolCallId = getToolEventId(event)
    const toolName = getToolEventName(event)
    const ok = agentEventBoolean(event, 'ok')
    const fileEdits = eventFileEdits(event)

    return {
      id: `tool:${toolCallId ?? fallbackId}`,
      kind: fileEdits ? 'file_edit' : 'tool',
      status: ok === false ? 'failed' : 'completed',
      title: fileEdits ? 'Edited files' : `${toolName} result`,
      summary: compactActivityPreview(agentEventString(event, 'contentPreview')) ?? (ok === false ? 'Tool failed.' : 'Tool returned a result.'),
      detail: activityDetail(event, ['contentPreview', 'metadata']),
      toolCallId,
      outputPreview: compactActivityPreview(agentEventString(event, 'contentPreview'), 260),
      fileEdits,
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'tool_call_completed') {
    const toolCallId = getToolEventId(event)
    const toolName = getToolEventName(event)
    const ok = agentEventBoolean(event, 'ok')
    const durationMs = agentEventNumber(event, 'durationMs')
    const fileEdits = eventFileEdits(event)

    return {
      id: `tool:${toolCallId ?? fallbackId}`,
      kind: fileEdits ? 'file_edit' : 'tool',
      status: ok === false ? 'failed' : 'completed',
      title: fileEdits ? (ok === false ? 'File edit failed' : 'Edited files') : `${toolName} ${ok === false ? 'failed' : 'completed'}`,
      summary: compactActivityPreview(agentEventString(event, 'contentPreview')) ?? (durationMs !== undefined ? `${(durationMs / 1000).toFixed(1)}s` : 'Tool call completed.'),
      detail: activityDetail(event, ['contentPreview', 'metadata', 'durationMs']),
      toolCallId,
      outputPreview: compactActivityPreview(agentEventString(event, 'contentPreview'), 260),
      fileEdits,
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'approval_pending' || type === 'approval_requested') {
    const approval = normalizePendingApproval(event)
    if (!approval) return null

    return {
      id: `approval:${approval.id}`,
      kind: 'approval',
      status: 'waiting_approval',
      title: `Waiting for approval: ${approval.toolName}`,
      summary: approval.reason ?? approval.safety ?? 'Approval is required before this action can continue.',
      detail: [approval.inputPreview, approval.risk, approval.sandboxMode, approval.approvalPolicy].filter(Boolean).join('\n') || undefined,
      approvalId: approval.id,
      inputPreview: compactActivityPreview(approval.inputPreview, 260),
      startedAtMs: approval.createdAtMs ?? createdAtMs,
    }
  }

  if (type === 'approval_answered' || type === 'approval_completed') {
    const approvalId = getApprovalEventId(event)
    if (!approvalId) return null
    const status = getApprovalStatus(event)

    return {
      id: `approval:${approvalId}`,
      kind: 'approval',
      status,
      title: status === 'rejected' ? 'Approval rejected' : 'Approval approved',
      summary: agentEventString(event, 'reason') ?? agentEventString(event, 'decision') ?? (status === 'rejected' ? 'The request was rejected.' : 'The request was approved.'),
      detail: activityDetail(event, ['decision', 'reason', 'resolvedBy']),
      approvalId,
      completedAtMs: createdAtMs,
    }
  }

  if (type === 'gui_action_started') {
    const guiActionId = agentEventString(event, 'guiActionId') ?? agentEventString(event, 'id')

    return {
      id: `gui:${guiActionId ?? fallbackId}`,
      kind: 'gui',
      status: 'running',
      title: 'GUI action started',
      summary: agentEventString(event, 'action') ?? agentEventString(event, 'method') ?? 'The agent is operating the GUI.',
      detail: activityDetail(event, ['action', 'target', 'text', 'keys', 'method']),
      startedAtMs: createdAtMs,
    }
  }

  if (type === 'gui_action_completed' || type === 'gui_action_failed') {
    const guiActionId = agentEventString(event, 'guiActionId') ?? agentEventString(event, 'id')
    const failed = type === 'gui_action_failed' || agentEventBoolean(event, 'ok') === false

    return {
      id: `gui:${guiActionId ?? fallbackId}`,
      kind: 'gui',
      status: failed ? 'failed' : 'completed',
      title: failed ? 'GUI action failed' : 'GUI action completed',
      summary: compactActivityPreview(agentEventString(event, 'message') ?? agentEventString(event, 'method')) ?? 'GUI action finished.',
      detail: activityDetail(event, ['message', 'method', 'screenshotPath', 'fallbackUsed']),
      outputPreview: compactActivityPreview(agentEventString(event, 'message'), 260),
      completedAtMs: createdAtMs,
    }
  }

  return null
}

export const upsertActivityPart = (activities: ActivityPart[] | undefined, nextPart: ActivityPart): ActivityPart[] => {
  const current = activities ?? []
  const index = current.findIndex((part) => part.id === nextPart.id)

  if (index < 0) return [...current, nextPart]

  return current.map((part, partIndex) =>
    partIndex === index
      ? {
          ...part,
          ...nextPart,
          startedAtMs: part.startedAtMs ?? nextPart.startedAtMs,
          inputPreview: nextPart.inputPreview ?? part.inputPreview,
          outputPreview: nextPart.outputPreview ?? part.outputPreview,
          detail: nextPart.detail ?? part.detail,
          fileEdits: nextPart.fileEdits ?? part.fileEdits,
        }
      : part,
  )
}

const mergeActivityPart = (currentPart: ActivityPart, nextPart: ActivityPart): ActivityPart => ({
  ...currentPart,
  ...nextPart,
  startedAtMs: currentPart.startedAtMs ?? nextPart.startedAtMs,
  inputPreview: nextPart.inputPreview ?? currentPart.inputPreview,
  outputPreview: nextPart.outputPreview ?? currentPart.outputPreview,
  detail: nextPart.detail ?? currentPart.detail,
  fileEdits: nextPart.fileEdits ?? currentPart.fileEdits,
})

export const appendAssistantTimelineText = (
  timelineParts: AssistantTimelinePart[] | undefined,
  nextText: string,
): AssistantTimelinePart[] => {
  if (!nextText) return timelineParts ?? []

  const currentParts = timelineParts ?? []
  const lastPart = currentParts[currentParts.length - 1]

  if (lastPart?.type === 'text') {
    return currentParts.map((part, index) =>
      index === currentParts.length - 1 && part.type === 'text' ? { ...part, text: part.text + nextText } : part,
    )
  }

  return [...currentParts, { id: `text:${currentParts.length}`, type: 'text', text: nextText }]
}

export const replaceAssistantTimelineText = (
  timelineParts: AssistantTimelinePart[] | undefined,
  text: string,
): AssistantTimelinePart[] => {
  const currentParts = timelineParts ?? []

  if (!text || text === assistantThinkingText) {
    return currentParts.filter((part) => part.type === 'activity')
  }

  if (currentParts.some((part) => part.type === 'text')) {
    let replaced = false
    const nextParts: AssistantTimelinePart[] = []

    for (const part of currentParts) {
      if (part.type === 'activity') {
        nextParts.push(part)
        continue
      }

      if (replaced) {
        continue
      }

      replaced = true
      nextParts.push({ ...part, text })
    }

    return nextParts
  }

  const activityParts = currentParts.filter((part) => part.type === 'activity')

  return [...activityParts, { id: 'text:final', type: 'text', text }]
}

export const upsertAssistantTimelineActivity = (
  timelineParts: AssistantTimelinePart[] | undefined,
  nextPart: ActivityPart,
): AssistantTimelinePart[] => {
  const currentParts = timelineParts ?? []
  const index = currentParts.findIndex((part) => part.type === 'activity' && part.activity.id === nextPart.id)

  if (index < 0) {
    return [...currentParts, { id: `activity:${nextPart.id}`, type: 'activity', activity: nextPart }]
  }

  return currentParts.map((part, partIndex) =>
    partIndex === index && part.type === 'activity'
      ? { ...part, activity: mergeActivityPart(part.activity, nextPart) }
      : part,
  )
}

const createHistoricalTimelineParts = (text: string, activities: ActivityPart[]): AssistantTimelinePart[] => {
  const activityParts = activities.map((activity) => ({
    id: `activity:${activity.id}`,
    type: 'activity' as const,
    activity,
  }))

  return text ? [...activityParts, { id: 'text:historical', type: 'text', text }] : activityParts
}

const timelineText = (timelineParts: AssistantTimelinePart[]) =>
  timelineParts
    .filter((part): part is Extract<AssistantTimelinePart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('')

const completeTimelineText = (
  timelineParts: AssistantTimelinePart[],
  finalText: string,
): AssistantTimelinePart[] => {
  if (!finalText || finalText === assistantThinkingText) {
    return timelineParts
  }

  const currentText = timelineText(timelineParts)
  if (!currentText) {
    return [...timelineParts, { id: 'text:historical', type: 'text', text: finalText }]
  }

  if (finalText.startsWith(currentText) && finalText.length > currentText.length) {
    return appendAssistantTimelineText(timelineParts, finalText.slice(currentText.length))
  }

  return replaceAssistantTimelineText(timelineParts, finalText)
}

const mergeTimelineActivities = (
  timelineParts: AssistantTimelinePart[],
  activities: ActivityPart[],
): AssistantTimelinePart[] =>
  activities.reduce(
    (currentParts, activity) => upsertAssistantTimelineActivity(currentParts, activity),
    timelineParts,
  )

const createTimelinePartsForMessage = (message: ChatMessage, group: ActivityEventGroup): AssistantTimelinePart[] => {
  if (timelineText(group.timelineParts).length > 0) {
    return completeTimelineText(group.timelineParts, message.text)
  }

  if (message.timelineParts?.length) {
    return completeTimelineText(mergeTimelineActivities(message.timelineParts, group.activities), message.text)
  }

  return createHistoricalTimelineParts(message.text, group.activities)
}

type ActivityEventGroup = {
  key: string
  runId?: string
  turnId?: string
  activities: ActivityPart[]
  timelineParts: AssistantTimelinePart[]
}

const activityGroupKey = (event: AgentRunEvent) => eventRunId(event) ?? eventTurnId(event)

const buildActivityGroupsFromEvents = (events: AgentRunEvent[]): ActivityEventGroup[] => {
  const groups: ActivityEventGroup[] = []
  const groupByKey = new Map<string, ActivityEventGroup>()
  let sequence = 0

  const ensureGroup = (event: AgentRunEvent, key: string): ActivityEventGroup => {
    const existing = groupByKey.get(key)
    if (existing) {
      existing.runId = existing.runId ?? eventRunId(event)
      existing.turnId = existing.turnId ?? eventTurnId(event)
      return existing
    }

    const group = {
      key,
      runId: eventRunId(event),
      turnId: eventTurnId(event),
      activities: [],
      timelineParts: [],
    }
    groupByKey.set(key, group)
    groups.push(group)
    return group
  }

  for (const event of events) {
    const key = activityGroupKey(event)
    if (!key) continue
    const group = ensureGroup(event, key)
    const type = getAgentRunEventType(event)

    if (type === 'agent_message_delta') {
      const delta = agentEventString(event, 'delta')
      if (delta) {
        group.timelineParts = appendAssistantTimelineText(group.timelineParts, delta)
      }
      continue
    }

    sequence += 1
    const activityPart = normalizeActivityPart(event, sequence)
    if (!activityPart) continue

    group.activities = upsertActivityPart(group.activities, activityPart)
    group.timelineParts = upsertAssistantTimelineActivity(group.timelineParts, activityPart)
  }

  return groups.filter((group) => group.activities.some(isVisibleActivityPart) || timelineText(group.timelineParts).length > 0)
}

export const attachActivityGroupsToMessages = (messages: ChatMessage[], events: AgentRunEvent[] | undefined): ChatMessage[] => {
  if (!events?.length) return messages

  const groups = buildActivityGroupsFromEvents(events)
  if (!groups.length) return messages

  const assistantIndexes = messages
    .map((message, index) => (message.role === 'assistant' ? index : -1))
    .filter((index) => index >= 0)
  if (!assistantIndexes.length) return messages

  const groupByMessageIndex = new Map<number, ActivityEventGroup>()
  const assignedMessageIndexes = new Set<number>()
  const unmatchedGroups: ActivityEventGroup[] = []

  for (const group of groups) {
    const matchingIndexes = assistantIndexes.filter((index) => {
      const message = messages[index]
      return (
        Boolean(group.runId && message?.runId === group.runId) ||
        Boolean(group.turnId && message?.turnId === group.turnId)
      )
    })
    const messageIndex = matchingIndexes[matchingIndexes.length - 1]
    if (messageIndex === undefined) {
      unmatchedGroups.push(group)
      continue
    }
    groupByMessageIndex.set(messageIndex, group)
    assignedMessageIndexes.add(messageIndex)
  }

  const fallbackAssistantIndexes = assistantIndexes.filter((index) => !assignedMessageIndexes.has(index))
  const startIndex = Math.max(0, fallbackAssistantIndexes.length - unmatchedGroups.length)
  for (let groupIndex = 0; groupIndex < unmatchedGroups.length; groupIndex += 1) {
    const messageIndex = fallbackAssistantIndexes[startIndex + groupIndex]
    if (messageIndex === undefined) continue
    groupByMessageIndex.set(messageIndex, unmatchedGroups[groupIndex]!)
  }

  return messages.map((message, index) => {
    const group = groupByMessageIndex.get(index)
    return group
      ? { ...message, activities: group.activities, timelineParts: createTimelinePartsForMessage(message, group) }
      : message
  })
}

export const mergeLoadedMessagesWithCurrent = (
  currentMessages: ChatMessage[],
  loadedMessages: ChatMessage[],
  loadedEvents: AgentRunEvent[] | undefined,
) => {
  const attachedLoadedMessages = attachActivityGroupsToMessages(loadedMessages, loadedEvents)
  const streamingMessages = currentMessages.filter((message) => message.streaming)

  if (!streamingMessages.length) {
    return attachedLoadedMessages
  }

  const loadedMessageIds = new Set(attachedLoadedMessages.map((message) => message.id))
  const preservedStreamingMessages = streamingMessages.filter((message) => !loadedMessageIds.has(message.id))

  return [...attachedLoadedMessages, ...preservedStreamingMessages]
}
