import type { UiMessagePart } from '../../backendApi'
import type { MessageAttachment } from './chatTypes'

export const createAttachmentId = () => `attachment_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

export const supportedImageMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export const isImageAttachment = (attachment: MessageAttachment) => attachment.mimeType.startsWith('image/') && Boolean(attachment.previewUrl)

export const formatAttachmentSize = (size: number) => {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  if (size >= 1024) return `${Math.round(size / 1024)} KB`

  return `${size} B`
}

export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('FileReader did not return a data URL')))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })

export const fileToMessageAttachment = async (file: File): Promise<MessageAttachment> => {
  const fileWithPath = file as File & { webkitRelativePath?: string }
  const path = fileWithPath.webkitRelativePath || file.name
  const mimeType = file.type || 'application/octet-stream'
  const image = supportedImageMimeTypes.has(mimeType)
  const previewUrl = image ? URL.createObjectURL(file) : undefined
  const dataUrl = image ? await readFileAsDataUrl(file) : undefined

  return {
    id: createAttachmentId(),
    name: file.name,
    path,
    size: file.size,
    mimeType,
    previewUrl,
    dataUrl,
  }
}

export const messagePartsFromPayload = (message: string, attachments?: MessageAttachment[]): UiMessagePart[] => {
  const parts: UiMessagePart[] = message ? [{ type: 'text', text: message }] : []

  for (const attachment of attachments ?? []) {
    if (!attachment.dataUrl || !supportedImageMimeTypes.has(attachment.mimeType)) {
      continue
    }

    parts.push({
      type: 'file',
      dataUrl: attachment.dataUrl,
      filename: attachment.name,
      mime: attachment.mimeType,
      sizeBytes: attachment.size,
      source: 'upload',
    })
  }

  return parts
}
