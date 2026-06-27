import type { HeartbeatSnapshot, HeartbeatTaskInput, UiHeartbeatTask } from './types'
import { asArray, asNumber, asString, formatDateTime, isRecord, jsonRequest, type AnyRecord, unwrapData } from './core'

const scheduleToText = (schedule: unknown): string => {
  if (typeof schedule === 'string') {
    return schedule
  }

  if (!isRecord(schedule)) {
    return 'manual'
  }

  const type = asString(schedule.type)

  if (type === 'daily') {
    return `daily ${asString(schedule.time) ?? ''}`.trim()
  }

  if (type === 'every') {
    return `every ${asNumber(schedule.intervalMs) ?? asString(schedule.interval) ?? ''}`.trim()
  }

  if (type === 'cron') {
    return `cron ${asString(schedule.expression) ?? asString(schedule.cron) ?? ''}`.trim()
  }

  if (type === 'once') {
    return `once ${formatDateTime(schedule.runAtMs) ?? ''}`.trim()
  }

  return type ?? 'manual'
}

const actionSummary = (action: unknown): string => {
  if (typeof action === 'string') {
    return action
  }

  if (!isRecord(action)) {
    return 'Scheduled automation'
  }

  return asString(action.summary) ?? asString(action.type) ?? asString(action.name) ?? 'Scheduled automation'
}

const actionTarget = (job: AnyRecord): string => {
  const delivery = isRecord(job.delivery) ? job.delivery : undefined
  const action = isRecord(job.action) ? job.action : undefined
  const payload = action && isRecord(action.payload) ? action.payload : undefined

  return (
    asString(delivery?.channelId) ??
    asString(delivery?.target) ??
    asString(payload?.channel) ??
    asString(payload?.target) ??
    'PandoShare Agent'
  )
}

const normalizeHeartbeatTask = (value: unknown): UiHeartbeatTask | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const id = asString(value.id) ?? asString(value.jobId) ?? asString(value.taskId)
  const name = asString(value.title) ?? asString(value.name) ?? id

  if (!name) {
    return undefined
  }

  return {
    id,
    name,
    schedule: asString(value.scheduleText) ?? scheduleToText(value.schedule),
    summary: asString(value.summary) ?? actionSummary(value.action ?? value.content),
    target: asString(value.target) ?? actionTarget(value),
    status: asString(value.status),
    lastRunAt: formatDateTime(value.lastRunAt ?? value.lastRunAtMs),
    nextRunAt: formatDateTime(value.nextRunAt ?? value.nextRunAtMs),
  }
}

export async function loadHeartbeatSnapshot(): Promise<HeartbeatSnapshot | undefined> {
  const [heartbeatStatus, heartbeatTasksResponse] = await Promise.all([
    jsonRequest<unknown>('/api/heartbeat/status'),
    jsonRequest<unknown>('/api/heartbeat/tasks'),
  ])

  const heartbeatTasksData = unwrapData(heartbeatTasksResponse)
  const heartbeatTasks = asArray(isRecord(heartbeatTasksData) ? heartbeatTasksData.tasks : heartbeatTasksData)
    .map(normalizeHeartbeatTask)
    .filter((task): task is UiHeartbeatTask => Boolean(task))

  if (heartbeatStatus || heartbeatTasks.length > 0) {
    const statusData = unwrapData(heartbeatStatus)
    const running = isRecord(statusData) && typeof statusData.running === 'boolean' ? statusData.running : undefined

    return { running, tasks: heartbeatTasks.length > 0 ? heartbeatTasks : undefined }
  }

  return undefined
}

export async function setHeartbeatRunning(running: boolean): Promise<boolean> {
  const response = await jsonRequest<unknown>('/api/heartbeat/status', {
    method: 'POST',
    body: JSON.stringify({ running }),
  })

  return response !== undefined
}

export async function runScheduledTask(taskId?: string): Promise<boolean> {
  if (!taskId) {
    return false
  }

  const response = await jsonRequest<unknown>(`/api/heartbeat/tasks/${encodeURIComponent(taskId)}/run`, {
    method: 'POST',
  })

  return response !== undefined
}

export async function pauseScheduledTask(taskId?: string, paused = true): Promise<boolean> {
  if (!taskId) {
    return false
  }

  const action = paused ? 'pause' : 'resume'
  const response = await jsonRequest<unknown>(`/api/heartbeat/tasks/${encodeURIComponent(taskId)}/${action}`, {
    method: 'POST',
  })

  return response !== undefined
}

export async function deleteScheduledTask(taskId?: string): Promise<boolean> {
  if (!taskId) {
    return false
  }

  const response = await jsonRequest<unknown>(`/api/heartbeat/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })
  const data = unwrapData(response)

  return isRecord(data) ? data.ok === true : response !== undefined
}

export async function createScheduledTask(input: HeartbeatTaskInput, runNow = false): Promise<UiHeartbeatTask | undefined> {
  const heartbeatResponse = await jsonRequest<unknown>('/api/heartbeat/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  const heartbeatTask = normalizeHeartbeatTask(unwrapData(heartbeatResponse))

  if (heartbeatTask) {
    if (runNow) {
      await runScheduledTask(heartbeatTask.id)
    }

    return heartbeatTask
  }

  return undefined
}
