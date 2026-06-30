import type { UiConversation, UiPinnedItem, UiProject, WorkspaceSnapshot } from './types'
import { asArray, asNumber, asString, isRecord, jsonRequest, unwrapData, unwrapOkRecord } from './core'
import { normalizeModels } from './providers'

const normalizeConversation = (value: unknown): UiConversation | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const metadata = isRecord(value.metadata) ? value.metadata : undefined
  const id =
    asString(value.id) ??
    asString(value.conversationId) ??
    asString(value.threadId) ??
    asString(metadata?.threadId)
  const name = asString(value.title) ?? asString(value.name) ?? asString(metadata?.title) ?? id

  if (!name) {
    return undefined
  }

  const updatedAtMs = asNumber(value.updatedAtMs) ?? asNumber(metadata?.updatedAtMs)

  return { id, name, pinned: Boolean(value.pinned), updatedAtMs }
}

const normalizeProject = (value: unknown): UiProject | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const id = asString(value.id) ?? asString(value.projectId)
  const name = asString(value.title) ?? asString(value.name) ?? id

  if (!name) {
    return undefined
  }

  const chats = asArray(value.chats ?? value.conversations)
    .map(normalizeConversation)
    .filter((chat): chat is UiConversation => Boolean(chat))
    .map((chat) => ({ id: chat.id, name: chat.name, pinned: Boolean(chat.pinned), updatedAtMs: chat.updatedAtMs }))

  return { id, name, chats }
}

const normalizePinnedItem = (value: unknown): UiPinnedItem | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const rawKind = asString(value.kind) ?? asString(value.type)
  const kind = rawKind === 'project' ? 'project' : rawKind === 'conversation' || rawKind === 'chat' ? 'chat' : undefined
  const sourceId = asString(value.sourceId) ?? asString(value.targetId) ?? asString(value.id)
  const sourceName = asString(value.sourceName) ?? asString(value.title) ?? asString(value.name) ?? sourceId

  if (!kind || !sourceName) {
    return undefined
  }

  return {
    id: `${kind}:${sourceId ?? sourceName}`,
    kind,
    sourceId,
    sourceName,
    label: asString(value.label) ?? `Pinned ${sourceName}`,
  }
}


export async function loadWorkspaceSnapshot(): Promise<WorkspaceSnapshot | undefined> {
  const response = await jsonRequest<unknown>('/api/workspace')
  const data = unwrapOkRecord(response)

  if (!data) {
    return undefined
  }

  return {
    pinnedItems: asArray(data.pinnedItems ?? data.pinned).map(normalizePinnedItem).filter(Boolean) as UiPinnedItem[],
    projects: asArray(data.projects).map(normalizeProject).filter(Boolean) as UiProject[],
    chats: asArray(data.conversations ?? data.chats).map(normalizeConversation).filter(Boolean) as UiConversation[],
    modelGroups: normalizeModels(data.modelGroups ?? data.models ?? data.providers),
  }
}

export async function createProject(title: string): Promise<UiProject | undefined> {
  const response = await jsonRequest<unknown>('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ title }),
  })

  return normalizeProject(unwrapData(response))
}

export async function createConversation(input: {
  title?: string
  scope: { type: 'global' } | { type: 'project'; projectId?: string; projectName?: string }
}): Promise<UiConversation | undefined> {
  const response = await jsonRequest<unknown>('/api/conversations', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return normalizeConversation(unwrapData(response))
}

export async function setPinnedItem(input: { kind: 'project' | 'conversation'; id?: string; title?: string }) {
  if (!input.id) {
    return false
  }

  const response = await jsonRequest<unknown>('/api/pins', {
    method: 'POST',
    body: JSON.stringify(input),
  })

  return response !== undefined
}

export async function unsetPinnedItem(id?: string) {
  if (!id) {
    return false
  }

  const response = await jsonRequest<unknown>(`/api/pins/${encodeURIComponent(id)}`, { method: 'DELETE' })
  const data = unwrapData(response)

  return isRecord(data) ? data.ok === true : response !== undefined
}
