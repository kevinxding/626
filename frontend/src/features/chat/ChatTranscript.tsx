import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, Files, Maximize2, X } from 'lucide-react'
import { ActivityTimeline } from '../activity/ActivityTimeline'
import { isVisibleActivityPart } from '../activity/activityVisibility'
import { isImageAttachment, formatAttachmentSize } from './chatAttachments'
import { assistantThinkingText } from './chatRuntime'
import type { ChatMessage, MessageAttachment } from './chatTypes'

function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="assistant-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  )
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

function AssistantTimelineContent({ message }: { message: ChatMessage }) {
  const timelineParts = message.timelineParts ?? []
  const hasTimelineParts = timelineParts.some((part) =>
    part.type === 'text' ? part.text.length > 0 : isVisibleActivityPart(part.activity),
  )

  if (!hasTimelineParts) {
    const visibleActivities = (message.activities ?? []).filter(isVisibleActivityPart)

    return (
      <>
        {visibleActivities.length > 0 ? <ActivityTimeline activities={visibleActivities} /> : null}
        <AssistantMarkdown text={message.text} />
      </>
    )
  }

  return (
    <>
      {timelineParts.map((part) =>
        part.type === 'text' ? (
          part.text ? <AssistantMarkdown key={part.id} text={part.text} /> : null
        ) : (
          <ActivityTimeline key={part.id} activities={[part.activity]} />
        ),
      )}
    </>
  )
}

export function ChatTranscript({ messages }: { messages: ChatMessage[] }) {
  const [copiedMessageId, setCopiedMessageId] = useState<number | null>(null)
  const transcriptRef = useRef<HTMLDivElement | null>(null)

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
    try {
      await navigator.clipboard.writeText(message.text)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = message.text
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

    setCopiedMessageId(message.id)
    window.setTimeout(() => {
      setCopiedMessageId((currentMessageId) => (currentMessageId === message.id ? null : currentMessageId))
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
                <div className="user-bubble">
                  {message.text ? <div>{message.text}</div> : null}
                  <MessageAttachmentGrid attachments={message.attachments} />
                </div>
              </motion.div>
            )
          }

          const complete = message.text !== assistantThinkingText && !message.streaming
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
                <AssistantTimelineContent message={message} />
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
