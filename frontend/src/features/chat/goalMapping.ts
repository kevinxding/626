import type { UiGoalSummary } from '../../backendApi'
import type { AttachedGoal } from './chatTypes'

export const goalSummaryToAttachedGoal = (goal: UiGoalSummary): AttachedGoal => ({
  goalId: goal.goalId ?? goal.id,
  threadId: goal.threadId,
  text: goal.objective || goal.title,
  paused: goal.status !== 'active',
  progressPercent: goal.progressPercent,
  status: goal.status,
  tokenBudget: goal.tokenBudget,
  tokensUsed: goal.tokensUsed,
  timeUsedSeconds: goal.timeUsedSeconds,
})
