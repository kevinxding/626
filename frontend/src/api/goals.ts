import type { ContinueGoalResult, UiGoalStatus, UiGoalSummary } from './types'
import { asNumber, asString, isRecord, jsonRequest, unwrapData } from './core'

const normalizeGoalSummary = (value: unknown): UiGoalSummary | undefined => {
  const data = unwrapData(value)
  const source = isRecord(data)
    ? isRecord(data.summary)
      ? data.summary
      : isRecord(data.goal)
        ? data.goal
        : data
    : value

  if (!isRecord(source)) {
    return undefined
  }

  const metadata = isRecord(source.metadata) ? source.metadata : source
  const id = asString(metadata.goalId) ?? asString(source.goalId) ?? asString(source.id) ?? asString(metadata.threadId) ?? asString(source.threadId)
  const objective = asString(source.objective) ?? asString(metadata.objective) ?? asString(metadata.title)
  const title = asString(metadata.title) ?? asString(source.title) ?? objective ?? id
  const rawStatus = asString(metadata.status) ?? asString(source.status) ?? 'active'
  const status = normalizeGoalStatus(rawStatus)

  if (!id || !title || !objective) {
    return undefined
  }

  return {
    id,
    threadId: asString(metadata.threadId) ?? asString(source.threadId),
    goalId: asString(metadata.goalId) ?? asString(source.goalId) ?? id,
    title,
    objective,
    status,
    tokenBudget: asNumber(metadata.tokenBudget) ?? asNumber(source.tokenBudget),
    tokensUsed: asNumber(metadata.tokensUsed) ?? asNumber(source.tokensUsed),
    timeUsedSeconds: asNumber(metadata.timeUsedSeconds) ?? asNumber(source.timeUsedSeconds),
    progressPercent: asNumber(metadata.progressPercent) ?? asNumber(source.progressPercent) ?? 0,
    requirementCount: asNumber(source.requirementCount) ?? asNumber(metadata.requirementCount) ?? 0,
    completedRequirementCount: asNumber(metadata.completedRequirementCount) ?? 0,
    blockerCount: asNumber(metadata.blockerCount) ?? 0,
    updatedAtMs: asNumber(metadata.updatedAtMs),
  }
}

const normalizeGoalStatus = (status: string): UiGoalStatus => {
  switch (status) {
    case 'paused':
    case 'blocked':
    case 'usageLimited':
    case 'budgetLimited':
    case 'complete':
      return status
    case 'usage_limited':
      return 'usageLimited'
    case 'budget_limited':
      return 'budgetLimited'
    case 'completed':
      return 'complete'
    default:
      return 'active'
  }
}

export async function loadThreadGoal(threadId: string): Promise<UiGoalSummary | undefined> {
  const response = await jsonRequest<unknown>(`/api/threads/${encodeURIComponent(threadId)}/goal`)

  return normalizeGoalSummary(response)
}

export async function setThreadGoal(
  threadId: string,
  input: { objective?: string; status?: UiGoalStatus; tokenBudget?: number },
): Promise<UiGoalSummary | undefined> {
  const response = await jsonRequest<unknown>(`/api/threads/${encodeURIComponent(threadId)}/goal`, {
    method: 'POST',
    body: JSON.stringify(input),
  })

  return normalizeGoalSummary(response)
}

export async function clearThreadGoal(threadId: string): Promise<UiGoalSummary | undefined> {
  const response = await jsonRequest<unknown>(`/api/threads/${encodeURIComponent(threadId)}/goal`, {
    method: 'DELETE',
  })

  return normalizeGoalSummary(response)
}

export async function continueThreadGoal(threadId: string): Promise<ContinueGoalResult | undefined> {
  const response = await jsonRequest<unknown>(`/api/threads/${encodeURIComponent(threadId)}/goal/continue`, {
    method: 'POST',
    body: JSON.stringify({ stream: true }),
  })
  const data = unwrapData(response)
  if (!isRecord(data)) {
    return undefined
  }

  return {
    ok: data.ok === true,
    runId: asString(data.runId),
    threadId: asString(data.threadId),
    summary: normalizeGoalSummary(data),
  }
}
