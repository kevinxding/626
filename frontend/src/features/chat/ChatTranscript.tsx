import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, Files, Maximize2, X } from 'lucide-react'
import { ActivityTimeline } from '../activity/ActivityTimeline'
import { isVisibleActivityPart } from '../activity/activityVisibility'
import type { ActivityPart, AssistantTimelinePart } from '../activity/activityTypes'
import { isImageAttachment, formatAttachmentSize } from './chatAttachments'
import { assistantThinkingText } from './chatRuntime'
import type { ChatMessage, MessageAttachment } from './chatTypes'

const extractTextContent = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(extractTextContent).join('')
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextContent(node.props.children)
  }

  return ''
}

const copyTextToClipboard = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    try {
      document.execCommand('copy')
    } finally {
      document.body.removeChild(textarea)
    }
  }
}

function MarkdownCodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const codeText = extractTextContent(children).replace(/\n$/u, '')

  const copyCode = async () => {
    if (!codeText) return

    await copyTextToClipboard(codeText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="markdown-code-block">
      <button
        className="markdown-code-copy"
        type="button"
        aria-label={copied ? 'Code copied' : 'Copy code'}
        title={copied ? 'Copied' : 'Copy'}
        onClick={() => void copyCode()}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
      <pre>{children}</pre>
    </div>
  )
}

function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="assistant-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

function AssistantThinkingIndicator() {
  return (
    <div className="assistant-thinking-line" aria-label="Thinking">
      <span className="thinking-shimmer-text">Thinking...</span>
    </div>
  )
}

const isAssistantTextContent = (text: string) => {
  const trimmedText = text.trim()

  return trimmedText.length > 0 && trimmedText !== assistantThinkingText
}

export function MessageAttachmentGrid({
  attachments,
  compact = false,
  onRemove,
}: {
  attachments?: MessageAttachment[]
  compact?: boolean
  onRemove?: (attachmentId: string) => void
}) {
  if (!attachments?.length) {
    return null
  }

  return (
    <div className={`message-attachments ${compact ? 'compact' : ''}`} aria-label="Attachments">
      {attachments.map((attachment) => {
        const image = isImageAttachment(attachment)
        const title = attachment.path && attachment.path !== attachment.name ? attachment.path : attachment.name

        return (
          <div className={`message-attachment-card ${image ? 'image' : 'file'}`} key={attachment.id} title={title}>
            {image ? (
              <a href={attachment.previewUrl} target="_blank" rel="noreferrer" aria-label={`Open ${attachment.name}`}>
                <img className="message-attachment-thumb" src={attachment.previewUrl} alt={attachment.name} />
              </a>
            ) : (
              <div className="message-attachment-file-icon" aria-hidden="true">
                <Files size={17} />
              </div>
            )}
            <div className="message-attachment-meta">
              <span className="message-attachment-name">{attachment.name}</span>
              <span className="message-attachment-size">{formatAttachmentSize(attachment.size)}</span>
            </div>
            {onRemove ? (
              <button
                className="message-attachment-remove"
                type="button"
                aria-label={`Remove ${attachment.name}`}
                onClick={() => onRemove(attachment.id)}
              >
                <X size={12} />
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function AssistantTimelineContent({ message, thinking }: { message: ChatMessage; thinking: boolean }) {
  const timelineParts = message.timelineParts ?? []
  const hasTimelineParts = timelineParts.some((part) =>
    part.type === 'text' ? isAssistantTextContent(part.text) : isVisibleActivityPart(part.activity),
  )

  if (!hasTimelineParts) {
    const visibleActivities = (message.activities ?? []).filter(isVisibleActivityPart)
    const thinkingOnly = thinking && message.text.trim() === assistantThinkingText
    const hasAssistantText = isAssistantTextContent(message.text)
    const showTrailingThinking = thinking && isAssistantTextContent(message.text)

    return (
      <>
        {visibleActivities.length > 0 ? <ActivityTimeline activities={visibleActivities} running={thinking && !hasAssistantText} /> : null}
        {thinkingOnly ? <AssistantThinkingIndicator /> : <AssistantMarkdown text={message.text} />}
        {showTrailingThinking ? <AssistantThinkingIndicator /> : null}
      </>
    )
  }

  const renderParts = groupAssistantTimelineParts(timelineParts)
  const showTrailingThinking = thinking && lastVisibleTimelinePartIsText(renderParts)
  const lastActivityPartIndex = findLastActivityRenderPartIndex(renderParts)

  return (
    <>
      {renderParts.map((part, partIndex) =>
        part.type === 'text' ? (
          part.text ? <AssistantMarkdown key={part.id} text={part.text} /> : null
        ) : (
          <ActivityTimeline key={part.id} activities={part.activities} running={thinking && partIndex === lastActivityPartIndex} />
        ),
      )}
      {showTrailingThinking ? <AssistantThinkingIndicator /> : null}
    </>
  )
}

type AssistantTimelineRenderPart =
  | Extract<AssistantTimelinePart, { type: 'text' }>
  | { id: string; type: 'activities'; activities: ActivityPart[] }

const groupAssistantTimelineParts = (timelineParts: AssistantTimelinePart[]): AssistantTimelineRenderPart[] => {
  const parts: AssistantTimelineRenderPart[] = []
  let activityBuffer: ActivityPart[] = []

  const flushActivities = () => {
    if (!activityBuffer.length) return
    parts.push({
      id: createActivityGroupRenderId(activityBuffer),
      type: 'activities',
      activities: activityBuffer,
    })
    activityBuffer = []
  }

  for (const part of timelineParts) {
    if (part.type === 'activity') {
      if (isVisibleActivityPart(part.activity)) {
        activityBuffer.push(part.activity)
      }
      continue
    }

    flushActivities()
    parts.push(part)
  }

  flushActivities()

  return parts
}

const lastVisibleTimelinePartIsText = (parts: AssistantTimelineRenderPart[]) => {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]

    if (part.type === 'text') {
      if (isAssistantTextContent(part.text)) return true
      continue
    }

    if (part.activities.some(isVisibleActivityPart)) return false
  }

  return false
}

const findLastActivityRenderPartIndex = (parts: AssistantTimelineRenderPart[]) => {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index].type === 'activities') return index
  }

  return -1
}

const createActivityGroupRenderId = (activities: ActivityPart[]) => {
  const first = activities[0]?.id ?? 'start'
  const last = activities[activities.length - 1]?.id ?? 'end'

  return `activities:${activities.length}:${first}:${last}`
}

export function ChatTranscript({
  messages,
  conversationKey,
  activeAssistantMessageId,
}: {
  messages: ChatMessage[]
  conversationKey: string
  activeAssistantMessageId?: number
}) {
  const [copiedMessageId, setCopiedMessageId] = useState<number | null>(null)
  const [copiedTimestampMessageId, setCopiedTimestampMessageId] = useState<number | null>(null)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const lastConversationKeyRef = useRef<string | null>(null)
  const pendingInitialScrollRef = useRef(true)
  const lastMessageId = messages[messages.length - 1]?.id

  useLayoutEffect(() => {
    if (lastConversationKeyRef.current !== conversationKey) {
      lastConversationKeyRef.current = conversationKey
      pendingInitialScrollRef.current = true
    }

    if (!pendingInitialScrollRef.current || messages.length === 0) return

    const transcript = transcriptRef.current
    if (!transcript) return

    const scrollToBottom = () => {
      transcript.scrollTo({ top: transcript.scrollHeight, behavior: 'auto' })
    }

    scrollToBottom()
    window.requestAnimationFrame(() => {
      scrollToBottom()
      pendingInitialScrollRef.current = false
    })
  }, [conversationKey, messages.length, lastMessageId])

  useEffect(() => {
    const transcript = transcriptRef.current
    if (!transcript) return

    const distanceFromBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight
    if (distanceFromBottom > 260) return

    window.requestAnimationFrame(() => {
      transcript.scrollTo({ top: transcript.scrollHeight, behavior: 'smooth' })
    })
  }, [messages])

  const copyMessage = async (message: ChatMessage) => {
    await copyTextToClipboard(message.text)

    setCopiedMessageId(message.id)
    window.setTimeout(() => {
      setCopiedMessageId((currentMessageId) => (currentMessageId === message.id ? null : currentMessageId))
    }, 1200)
  }

  const copyMessageTimestamp = async (message: ChatMessage) => {
    await copyTextToClipboard(message.time)

    setCopiedTimestampMessageId(message.id)
    window.setTimeout(() => {
      setCopiedTimestampMessageId((currentMessageId) => (currentMessageId === message.id ? null : currentMessageId))
    }, 1200)
  }

  const lastAssistantMessageId = [...messages].reverse().find((message) => message.role === 'assistant')?.id

  return (
    <div className="message-stack chat-transcript" aria-label="chat content" ref={transcriptRef}>
      <div className="chat-stream">
        {messages.map((message) => {
          if (message.role === 'user') {
            return (
              <motion.div
                className="chat-row user-row"
                key={message.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22 }}
              >
                <div className="user-message">
                  <div className="user-bubble">
                    {message.text ? <div>{message.text}</div> : null}
                    <MessageAttachmentGrid attachments={message.attachments} />
                  </div>
                  <div className="message-actions user-message-actions" aria-label="message actions">
                    <button
                      className="message-action-button"
                      type="button"
                      aria-label={copiedMessageId === message.id ? 'Message copied' : 'Copy message'}
                      title={copiedMessageId === message.id ? 'Copied' : 'Copy'}
                      onClick={() => void copyMessage(message)}
                    >
                      {copiedMessageId === message.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                    <button
                      className="message-time-button"
                      type="button"
                      aria-label={copiedTimestampMessageId === message.id ? 'Timestamp copied' : 'Copy timestamp'}
                      title={copiedTimestampMessageId === message.id ? 'Copied' : 'Copy timestamp'}
                      onClick={() => void copyMessageTimestamp(message)}
                    >
                      {message.time}
                    </button>
                  </div>
                </div>
              </motion.div>
            )
          }

          const generating = Boolean(message.streaming || message.id === activeAssistantMessageId)
          const complete = message.text !== assistantThinkingText && !generating
          const latest = complete && message.id === lastAssistantMessageId
          const actionClass = complete ? (latest ? 'assistant-latest' : 'assistant-history') : 'assistant-generating'

          return (
            <motion.div
              className={`chat-row assistant-row ${actionClass}`}
              key={message.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24 }}
            >
              <div className="assistant-reply">
                <AssistantTimelineContent message={message} thinking={generating} />
                {complete ? (
                  <div className="message-actions" aria-label="message actions">
                    <button
                      className="message-action-button"
                      type="button"
                      aria-label={copiedMessageId === message.id ? 'Reply copied' : 'Copy reply'}
                      title={copiedMessageId === message.id ? 'Copied' : 'Copy'}
                      onClick={() => void copyMessage(message)}
                    >
                      {copiedMessageId === message.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                    <button className="message-action-button" type="button" aria-label="expand reply">
                      <Maximize2 size={13} />
                    </button>
                    <span className="message-time">{message.time}</span>
                  </div>
                ) : null}
              </div>
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}
