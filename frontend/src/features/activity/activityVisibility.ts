import type { ActivityPart } from './activityTypes'

export const isVisibleActivityPart = (activityPart: ActivityPart) =>
  activityPart.kind !== 'model' && activityPart.kind !== 'context' && activityPart.kind !== 'turn'
