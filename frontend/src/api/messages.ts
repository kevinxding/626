import type { UiChatMessage, UiMessageAttachment, UiMessagePart } from './types'
import { asArray, asNumber, asString, isRecord } from './core'

const nowTime = () => {
  const now = new Date()

  return `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`
}

const formatDateTime = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.trim()) {
    return value
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)

    if (!Number.isNaN(date.getTime())) {
      const yyyy = date.getFullYear()
      const mm = String(date.getMonth() + 1).padStart(2, '0')
      const dd = String(date.getDate()).padStart(2, '0')
      const hh = String(date.getHours()).padStart(2, '0')
      const mi = String(date.getMinutes()).padStart(2, '0')
      const ss = String(date.getSeconds()).padStart(2, '0')

      return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`
    }
  }

  return undefined
}

const stableUiMessageId = (value: Record<string, unknown>): number => {
  const numeric = asNumber(value.id)

  if (numeric !== undefined) {
    return numeric
  }

  const createdAtMs = asNumber(value.createdAtMs)
  const seed = asString(value.id) ?? `${asString(value.role) ?? 'message'}:${asString(value.content) ?? asString(value.text) ?? ''}:${createdAtMs ?? ''}`
  let hash = 0

  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0
  }

  if (createdAtMs !== undefined) {
    return createdAtMs + Math.abs(hash % 1000)
  }

  return Math.abs(hash) + 1_000_000
}

export const normalizeMessage = (value: unknown): UiChatMessage | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const role = value.role === 'user' || value.role === 'assistant' ? value.role : undefined
  const text = asString(value.text) ?? asString(value.content) ?? asString(value.message)
  const parts = normalizeMessageParts(value.parts)
  const attachments = normalizeMessageAttachments(value.attachments, parts)

  if (!role || (!text && parts.length === 0)) {
    return undefined
  }

  return {
    id: stableUiMessageId(value),
    role,
    text: text ?? '',
    time: asString(value.time) ?? formatDateTime(value.createdAtMs) ?? nowTime(),
    runId: asString(value.runId),
    turnId: asString(value.turnId),
    ...(parts.length ? { parts } : {}),
    ...(attachments.length ? { attachments } : {}),
  }
}

const normalizeMessageParts = (value: unknown): UiMessagePart[] => asArray(value)
  .map((part): UiMessagePart | undefined => {
    if (!isRecord(part)) {
      return undefined
    }
    if (part.type === 'text') {
      const text = asString(part.text)
      return text ? { type: 'text', text } : undefined
    }
    if (part.type === 'file') {
      return {
        type: 'file',
        mediaId: asString(part.mediaId),
        url: asString(part.url),
        dataUrl: asString(part.dataUrl),
        filename: asString(part.filename) ?? asString(part.name) ?? 'media',
        mime: asString(part.mime) ?? asString(part.mimeType) ?? 'application/octet-stream',
        sizeBytes: asNumber(part.sizeBytes) ?? asNumber(part.size) ?? 0,
        source: asString(part.source),
      }
    }
    return undefined
  })
  .filter((part): part is UiMessagePart => Boolean(part))

const normalizeMessageAttachments = (value: unknown, parts: UiMessagePart[]): UiMessageAttachment[] => {
  const explicit = asArray(value)
    .map((attachment): UiMessageAttachment | undefined => {
      if (!isRecord(attachment)) {
        return undefined
      }
      const name = asString(attachment.name) ?? asString(attachment.filename) ?? 'media'
      const mimeType = asString(attachment.mimeType) ?? asString(attachment.mime) ?? 'application/octet-stream'
      return {
        id: asString(attachment.id) ?? asString(attachment.mediaId) ?? name,
        name,
        size: asNumber(attachment.size) ?? asNumber(attachment.sizeBytes) ?? 0,
        mimeType,
        previewUrl: asString(attachment.previewUrl) ?? asString(attachment.url),
        path: asString(attachment.path),
      }
    })
    .filter((attachment): attachment is UiMessageAttachment => Boolean(attachment))

  if (explicit.length > 0) {
    return explicit
  }

  return parts
    .filter((part): part is Extract<UiMessagePart, { type: 'file' }> => part.type === 'file')
    .map((part) => ({
      id: part.mediaId ?? part.url ?? part.filename,
      name: part.filename,
      size: part.sizeBytes,
      mimeType: part.mime,
      previewUrl: part.mime.startsWith('image/') ? part.url ?? part.dataUrl : undefined,
      path: part.filename,
    }))
}

