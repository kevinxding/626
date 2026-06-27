import type { ChatMessage } from './chatTypes'

export const backendUnavailableReply = 'Backend or model request failed. Check the Pando backend status and retry.'
export const assistantThinkingText = 'Thinking...'

export const initialMessages: ChatMessage[] = []

export const formatMessageTime = () => {
  const now = new Date()

  return `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`
}

export const takeSmoothStreamChunk = (queue: string, completed: boolean) => {
  const chars = Array.from(queue)
  const length = chars.length
  const size = length > 240 ? 24 : length > 120 ? 12 : length > 60 ? 6 : completed && length > 24 ? 3 : 1

  return {
    chunk: chars.slice(0, size).join(''),
    rest: chars.slice(size).join(''),
    delayMs: completed || length > 80 ? 8 : 22,
  }
}
export const createClientMessageId = () => Date.now()
