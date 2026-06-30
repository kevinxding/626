import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  GitBranch,
  MessageSquarePlus,
  MoreHorizontal,
  Pin,
} from 'lucide-react'
import {
  clearThreadGoal,
  compactConversation,
  continueThreadGoal,
  createConversation,
  loadConversationEvents,
  loadConversationMessages,
  loadPendingApprovals,
  loadThreadGoal,
  loadWorkspaceSnapshot,
  resolveApproval,
  sendConversationMessage,
  setThreadGoal,
  streamRun,
  stopRun,
  type AgentRunEvent,
  type ApprovalDecision,
} from '../../backendApi'
import type { ActiveChat } from '../app/appTypes'
import { getActiveProjectName } from '../app/chatIdentity'
import type { ContextUsage } from '../context/contextUsage'
import {
  agentEventString,
  appendAssistantTimelineText,
  attachActivityGroupsToMessages,
  deriveContextUsageFromEvents,
  eventRunId,
  eventTurnId,
  extractContextUsageFromEvent,
  getAgentRunEventType,
  getApprovalEventId,
  mergeLoadedMessagesWithCurrent,
  normalizeActivityPart,
  normalizeGoalEventSummary,
  normalizePendingApproval,
  replaceAssistantTimelineText,
  upsertActivityPart,
  upsertAssistantTimelineActivity,
} from './activityEventMapping'
import { ChatTranscript } from './ChatTranscript'
import { Composer } from './Composer'
import {
  assistantThinkingText,
  backendUnavailableReply,
  createClientMessageId,
  formatMessageTime,
  initialMessages,
  takeSmoothStreamChunk,
} from './chatRuntime'
import type { AttachedGoal, ChatMessage, ComposerSendPayload, PendingApprovalItem, SmoothWriterState } from './chatTypes'
import { goalSummaryToAttachedGoal } from './goalMapping'

type ActiveRunState = {
  runId: string
  threadId: string
  assistantId: number
  stopping: boolean
}

const approvalSyncBaseDelayMs = 3000
const approvalSyncMaxDelayMs = 30000

const describeRequestError = (error: unknown) => (error instanceof Error ? error.message : String(error))

function MainChat({ activeChat, onChatTitleUpdate }: { activeChat: ActiveChat; onChatTitleUpdate?: (chatId: string, threadId: string, title: string) => void }) {
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>({})
  const [conversationIdsByChat, setConversationIdsByChat] = useState<Record<string, string>>({})
  const [attachedGoal, setAttachedGoal] = useState<AttachedGoal | null>(null)
  const [pendingApprovals, setPendingApprovals] = useState<Record<string, PendingApprovalItem>>({})
  const [approvalSyncIssue, setApprovalSyncIssue] = useState<string | undefined>()
  const [contextUsageByChat, setContextUsageByChat] = useState<Record<string, ContextUsage>>({})
  const [activeRunsByChat, setActiveRunsByChat] = useState<Record<string, ActiveRunState>>({})
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const smoothWritersRef = useRef<Map<number, SmoothWriterState>>(new Map())
  const runStreamCleanupsRef = useRef<Map<string, () => void>>(new Map())
  const activitySequenceRef = useRef(0)
  const activeConversationId = conversationIdsByChat[activeChat.id] ?? activeChat.conversationId
  const visibleAttachedGoal = activeConversationId ? attachedGoal : null
  const messages = messagesByChat[activeChat.id] ?? initialMessages
  const contextUsage = contextUsageByChat[activeChat.id]
  const activeRun = activeRunsByChat[activeChat.id]
  const visiblePendingApprovals = Object.values(pendingApprovals).filter(
    (approval) => !approval.threadId || !activeConversationId || approval.threadId === activeConversationId,
  )

  const runStreamKey = (chatId: string, runId: string) => `${chatId}:${runId}`

  const registerActiveRun = (chatId: string, run: Omit<ActiveRunState, 'stopping'>) => {
    setActiveRunsByChat((currentRuns) => ({
      ...currentRuns,
      [chatId]: { ...run, stopping: false },
    }))
  }

  const registerRunStreamCleanup = (chatId: string, runId: string, cleanup: () => void) => {
    runStreamCleanupsRef.current.set(runStreamKey(chatId, runId), cleanup)
  }

  const clearActiveRun = (chatId: string, runId: string) => {
    runStreamCleanupsRef.current.delete(runStreamKey(chatId, runId))
    setActiveRunsByChat((currentRuns) => {
      const currentRun = currentRuns[chatId]
      if (!currentRun || currentRun.runId !== runId) {
        return currentRuns
      }

      const nextRuns = { ...currentRuns }
      delete nextRuns[chatId]
      return nextRuns
    })
  }

  const setActiveRunStopping = (chatId: string, runId: string, stopping: boolean) => {
    setActiveRunsByChat((currentRuns) => {
      const currentRun = currentRuns[chatId]
      if (!currentRun || currentRun.runId !== runId) {
        return currentRuns
      }

      return {
        ...currentRuns,
        [chatId]: { ...currentRun, stopping },
      }
    })
  }

  useEffect(() => {
    let active = true

    if (!activeConversationId) return

    void loadThreadGoal(activeConversationId).then((goalSummary) => {
      if (active) {
        setAttachedGoal(goalSummary ? goalSummaryToAttachedGoal(goalSummary) : null)
      }
    })

    return () => {
      active = false
    }
  }, [activeConversationId])

  useEffect(() => {
    let active = true

    if (activeConversationId) {
      void Promise.all([
        loadConversationMessages(activeConversationId),
        loadConversationEvents(activeConversationId),
      ]).then(([loadedMessages, loadedEvents]) => {
        if (active && loadedMessages && loadedMessages.length > 0) {
          setMessagesByChat((currentMessagesByChat) => ({
            ...currentMessagesByChat,
            [activeChat.id]: mergeLoadedMessagesWithCurrent(
              currentMessagesByChat[activeChat.id] ?? initialMessages,
              loadedMessages,
              loadedEvents,
            ),
          }))
        }

        const loadedContextUsage = deriveContextUsageFromEvents(loadedEvents)
        if (active && loadedContextUsage) {
          setContextUsageByChat((currentUsageByChat) => ({
            ...currentUsageByChat,
            [activeChat.id]: loadedContextUsage,
          }))
        }
      })
    }

    return () => {
      active = false
    }
  }, [activeChat.id, activeConversationId])
  useEffect(() => {
    const smoothWriters = smoothWritersRef.current

    return () => {
      for (const writer of smoothWriters.values()) {
        if (writer.timer !== null) {
          window.clearTimeout(writer.timer)
        }
      }
      smoothWriters.clear()
    }
  }, [])

  useEffect(() => {
    const cleanups = runStreamCleanupsRef.current

    return () => {
      for (const cleanup of cleanups.values()) {
        cleanup()
      }
      cleanups.clear()
    }
  }, [])

  const updateAssistantMessage = (assistantId: number, nextText: string, append = false) => {
    setMessagesByChat((currentMessagesByChat) => ({
      ...currentMessagesByChat,
      [activeChat.id]: (currentMessagesByChat[activeChat.id] ?? initialMessages).map((message) => {
        if (message.id !== assistantId) return message

        const nextTimelineParts = append
          ? appendAssistantTimelineText(message.timelineParts, nextText)
          : replaceAssistantTimelineText(message.timelineParts, nextText)

        return {
          ...message,
          text: append ? (message.text === assistantThinkingText ? '' : message.text) + nextText : nextText,
          timelineParts: nextTimelineParts,
          streaming: append ? message.streaming : false,
        }
      }),
    }))
  }

  const updateAssistantRunScope = (assistantId: number, runId?: string, turnId?: string) => {
    if (!runId && !turnId) return

    setMessagesByChat((currentMessagesByChat) => ({
      ...currentMessagesByChat,
      [activeChat.id]: (currentMessagesByChat[activeChat.id] ?? initialMessages).map((message) =>
        message.id === assistantId
          ? {
              ...message,
              runId: runId ?? message.runId,
              turnId: turnId ?? message.turnId,
            }
          : message,
      ),
    }))
  }

  const flushSmoothWriterQueue = (assistantId: number) => {
    const writer = smoothWritersRef.current.get(assistantId)
    if (!writer?.queue) return

    if (writer.timer !== null) {
      window.clearTimeout(writer.timer)
      writer.timer = null
    }

    const queuedText = writer.queue
    writer.queue = ''
    updateAssistantMessage(assistantId, queuedText, true)
  }

  const refreshAssistantActivities = (conversationId: string) => {
    void loadConversationEvents(conversationId).then((loadedEvents) => {
      if (!loadedEvents?.length) return

      setMessagesByChat((currentMessagesByChat) => ({
        ...currentMessagesByChat,
        [activeChat.id]: attachActivityGroupsToMessages(
          currentMessagesByChat[activeChat.id] ?? initialMessages,
          loadedEvents,
        ),
      }))
    })
  }

  const updateAssistantActivity = (assistantId: number, event: AgentRunEvent) => {
    activitySequenceRef.current += 1
    const activityPart = normalizeActivityPart(event, activitySequenceRef.current)
    if (!activityPart) return
    const runId = eventRunId(event)
    const turnId = eventTurnId(event)

    flushSmoothWriterQueue(assistantId)

    setMessagesByChat((currentMessagesByChat) => ({
      ...currentMessagesByChat,
      [activeChat.id]: (currentMessagesByChat[activeChat.id] ?? initialMessages).map((message) => {
        const matchesAssistant =
          message.id === assistantId ||
          Boolean(runId && message.runId === runId) ||
          Boolean(turnId && message.turnId === turnId)

        if (!matchesAssistant) return message

        const scopedMessage = {
          ...message,
          runId: runId ?? message.runId,
          turnId: turnId ?? message.turnId,
        }

        return {
          ...scopedMessage,
          activities: upsertActivityPart(scopedMessage.activities, activityPart),
          timelineParts: upsertAssistantTimelineActivity(scopedMessage.timelineParts, activityPart),
        }
      }),
    }))
  }

  function scheduleSmoothWriter(assistantId: number, delayMs = 0) {
    const writer = smoothWritersRef.current.get(assistantId)
    if (!writer || writer.timer !== null) return

    writer.timer = window.setTimeout(() => drainSmoothWriter(assistantId), delayMs)
  }

  const setAssistantStreaming = (assistantId: number, streaming: boolean) => {
    setMessagesByChat((currentMessagesByChat) => ({
      ...currentMessagesByChat,
      [activeChat.id]: (currentMessagesByChat[activeChat.id] ?? initialMessages).map((message) =>
        message.id === assistantId ? { ...message, streaming } : message,
      ),
    }))
  }

  function drainSmoothWriter(assistantId: number) {
    const writer = smoothWritersRef.current.get(assistantId)
    if (!writer) return

    writer.timer = null
    if (!writer.queue) {
      if (writer.completed) {
        setAssistantStreaming(assistantId, false)
        smoothWritersRef.current.delete(assistantId)
      }
      return
    }

    const nextChunk = takeSmoothStreamChunk(writer.queue, writer.completed)
    writer.queue = nextChunk.rest
    updateAssistantMessage(assistantId, nextChunk.chunk, true)

    if (writer.queue) {
      scheduleSmoothWriter(assistantId, nextChunk.delayMs)
      return
    }

    if (writer.completed) {
      setAssistantStreaming(assistantId, false)
      smoothWritersRef.current.delete(assistantId)
    }
  }

  const enqueueSmoothAssistantText = (assistantId: number, delta: string) => {
    const writer = smoothWritersRef.current.get(assistantId) ?? { queue: '', timer: null, completed: false }
    writer.queue += delta
    smoothWritersRef.current.set(assistantId, writer)
    scheduleSmoothWriter(assistantId)
  }

  const completeSmoothAssistantText = (assistantId: number) => {
    const writer = smoothWritersRef.current.get(assistantId)
    if (!writer) {
      setAssistantStreaming(assistantId, false)
      return
    }

    writer.completed = true
    if (writer.timer !== null) {
      window.clearTimeout(writer.timer)
      writer.timer = null
    }
    scheduleSmoothWriter(assistantId)
  }

  const reconcilePendingApprovals = async (options: { clearSubmitting?: boolean; targetApprovalId?: string } = {}) => {
    const pending = await loadPendingApprovals()
    if (!pending) {
      return false
    }

    const pendingIds = new Set(pending.map((approval) => approval.approvalId))
    const targetCleared = Boolean(options.targetApprovalId && !pendingIds.has(options.targetApprovalId))

    setPendingApprovals((currentApprovals) => {
      let changed = false
      const nextApprovals = { ...currentApprovals }

      for (const [approvalId, approval] of Object.entries(currentApprovals)) {
        if (pendingIds.has(approvalId)) {
          continue
        }

        if (approval.status === 'failed' || (options.clearSubmitting && approval.status === 'submitting')) {
          delete nextApprovals[approvalId]
          changed = true
        }
      }

      return changed ? nextApprovals : currentApprovals
    })

    return targetCleared
  }

  useEffect(() => {
    let active = true
    let failureCount = 0
    let timeoutId: number | undefined

    const scheduleSync = (delayMs: number) => {
      timeoutId = window.setTimeout(syncApprovals, delayMs)
    }

    const syncApprovals = () => {
      if (!active) {
        return
      }

      void reconcilePendingApprovals()
        .then(() => {
          if (!active) return
          failureCount = 0
          setApprovalSyncIssue(undefined)
          scheduleSync(approvalSyncBaseDelayMs)
        })
        .catch((error) => {
          if (!active) return
          failureCount += 1
          setApprovalSyncIssue(`Approval sync is disconnected. ${describeRequestError(error)}`)

          const retryDelayMs = Math.min(
            approvalSyncMaxDelayMs,
            approvalSyncBaseDelayMs * 2 ** Math.min(failureCount, 3),
          )
          scheduleSync(retryDelayMs)
        })
    }

    syncApprovals()

    return () => {
      active = false
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [activeConversationId])

  const handleRunEvent = (event: AgentRunEvent, assistantId?: number) => {
    if (assistantId !== undefined) {
      updateAssistantActivity(assistantId, event)
    }

    setContextUsageByChat((currentUsageByChat) => {
      const nextUsage = extractContextUsageFromEvent(event, currentUsageByChat[activeChat.id])

      return nextUsage ? { ...currentUsageByChat, [activeChat.id]: nextUsage } : currentUsageByChat
    })

    const type = getAgentRunEventType(event)

    if (type === 'goal_updated') {
      const goalSummary = normalizeGoalEventSummary(event)
      if (goalSummary && (!activeConversationId || goalSummary.threadId === activeConversationId)) {
        setAttachedGoal(goalSummaryToAttachedGoal(goalSummary))
      }
      return
    }

    if (type === 'goal_cleared') {
      const goalSummary = normalizeGoalEventSummary(event)
      if (!goalSummary?.threadId || !activeConversationId || goalSummary.threadId === activeConversationId) {
        setAttachedGoal(null)
      }
      return
    }

    if (type === 'thread_title_updated') {
      const threadId = agentEventString(event, 'threadId')
      const title = agentEventString(event, 'title')

      if (threadId && title) {
        onChatTitleUpdate?.(activeChat.id, threadId, title)
        window.dispatchEvent(new CustomEvent('pando:workspace-updated'))
      }

      return
    }

    if (type === 'approval_pending' || type === 'approval_requested') {
      const approval = normalizePendingApproval(event)
      if (!approval) {
        return
      }

      setPendingApprovals((currentApprovals) => ({
        ...currentApprovals,
        [approval.id]: { ...currentApprovals[approval.id], ...approval, status: currentApprovals[approval.id]?.status ?? 'pending' },
      }))
      return
    }

    if (type === 'approval_answered' || type === 'approval_completed') {
      const approvalId = getApprovalEventId(event)
      if (!approvalId) {
        return
      }

      setPendingApprovals((currentApprovals) => {
        if (!currentApprovals[approvalId]) {
          return currentApprovals
        }

        const nextApprovals = { ...currentApprovals }
        delete nextApprovals[approvalId]
        return nextApprovals
      })
    }
  }

  const handleApprovalDecision = (approvalId: string, decision: ApprovalDecision) => {
    const selectedApproval = pendingApprovals[approvalId]
    if (!selectedApproval) {
      return
    }

    setPendingApprovals((currentApprovals) => {
      const currentApproval = currentApprovals[approvalId]
      if (!currentApproval) {
        return currentApprovals
      }

      const nextApprovals = { ...currentApprovals }
      delete nextApprovals[approvalId]
      return nextApprovals
    })

    void (async () => {
      let result
      try {
        result = await resolveApproval(approvalId, decision)
      } catch {
        result = undefined
      }

      if (!result) {
        const clearedByBackendState = await reconcilePendingApprovals({
          targetApprovalId: approvalId,
        })
        if (clearedByBackendState) {
          return
        }

        setPendingApprovals((currentApprovals) => {
          if (currentApprovals[approvalId]) {
            return currentApprovals
          }

          return {
            ...currentApprovals,
            [approvalId]: { ...selectedApproval, status: 'failed', error: 'Submit failed. You can retry.' },
          }
        })
        return
      }
    })()
  }

  const handleCreateGoal = async (objective: string) => {
    const conversationId = await ensureConversationId()
    if (!conversationId) {
      return false
    }

    const summary = await setThreadGoal(conversationId, { objective, status: 'active' })
    if (!summary) {
      return false
    }

    setAttachedGoal(goalSummaryToAttachedGoal(summary))
    return true
  }

  const handleToggleGoalPaused = async () => {
    const currentGoal = visibleAttachedGoal
    const threadId = currentGoal?.threadId ?? activeConversationId
    if (!currentGoal || !threadId) {
      return
    }

    const summary = await setThreadGoal(threadId, { status: currentGoal.paused ? 'active' : 'paused' })
    if (summary) {
      setAttachedGoal(goalSummaryToAttachedGoal(summary))
    }
  }

  const handleContinueGoal = async () => {
    const chatId = activeChat.id
    if (activeRunsByChat[chatId]) {
      return
    }

    const currentGoal = visibleAttachedGoal
    if (!currentGoal || currentGoal.paused) {
      return
    }

    const conversationId = currentGoal.threadId ?? (await ensureConversationId())
    if (!conversationId) {
      return
    }

    const assistantId = createClientMessageId()
    setMessagesByChat((currentMessagesByChat) => {
      const currentMessages = currentMessagesByChat[chatId] ?? initialMessages
      return {
        ...currentMessagesByChat,
        [chatId]: [
          ...currentMessages,
          { id: assistantId, role: 'assistant', text: assistantThinkingText, time: formatMessageTime(), activities: [], timelineParts: [], streaming: true },
        ],
      }
    })

    try {
      const result = await continueThreadGoal(conversationId)
      if (!result?.runId) {
        updateAssistantMessage(assistantId, backendUnavailableReply)
        return
      }
      const runId = result.runId
      updateAssistantRunScope(assistantId, runId)
      if (result.summary) {
        setAttachedGoal(goalSummaryToAttachedGoal(result.summary))
      }

      const resultThreadId = result.threadId ?? conversationId
      registerActiveRun(chatId, {
        runId,
        threadId: resultThreadId,
        assistantId,
      })
      let sawDelta = false
      const cleanup = streamRun(resultThreadId, runId, {
        onDelta: (delta) => {
          sawDelta = true
          enqueueSmoothAssistantText(assistantId, delta)
        },
        onEvent: (event) => handleRunEvent(event, assistantId),
        onDone: () => {
          completeSmoothAssistantText(assistantId)
          refreshAssistantActivities(resultThreadId)
          clearActiveRun(chatId, runId)
          void loadThreadGoal(conversationId).then((goalSummary) => {
            setAttachedGoal(goalSummary ? goalSummaryToAttachedGoal(goalSummary) : null)
          })
        },
        onError: () => {
          completeSmoothAssistantText(assistantId)
          refreshAssistantActivities(resultThreadId)
          clearActiveRun(chatId, runId)
          if (!sawDelta) {
            updateAssistantMessage(assistantId, backendUnavailableReply)
          }
        },
      })
      registerRunStreamCleanup(chatId, runId, cleanup)
    } catch {
      updateAssistantMessage(assistantId, backendUnavailableReply)
    }
  }

  const handleClearGoal = async () => {
    const threadId = visibleAttachedGoal?.threadId ?? activeConversationId
    if (threadId) {
      await clearThreadGoal(threadId)
    }
    setAttachedGoal(null)
  }

  const refreshActiveChatTitle = (threadId?: string) => {
    if (!threadId) {
      return
    }

    void loadWorkspaceSnapshot()
      .then((snapshot) => {
        const chat = snapshot?.chats?.find((item) => item.id === threadId)
        if (!chat?.name) {
          return
        }

        onChatTitleUpdate?.(activeChat.id, threadId, chat.name)
        window.dispatchEvent(new CustomEvent('pando:workspace-updated'))
      })
      .catch(() => undefined)
  }

  const ensureConversationId = async () => {
    if (activeConversationId) {
      return activeConversationId
    }

    const projectName = getActiveProjectName(activeChat.id)
    const createdConversation = await createConversation({
      title: activeChat.title,
      scope:
        activeChat.projectId || projectName
          ? { type: 'project', projectId: activeChat.projectId, projectName: projectName ?? undefined }
          : { type: 'global' },
    })

    if (!createdConversation?.id) {
      return undefined
    }

    setConversationIdsByChat((currentIds) => ({ ...currentIds, [activeChat.id]: createdConversation.id as string }))

    return createdConversation.id
  }

  const handleSend = (payload: ComposerSendPayload) => {
    const chatId = activeChat.id
    if (activeRunsByChat[chatId]) {
      return
    }

    const time = formatMessageTime()
    const userId = Date.now()
    const assistantId = userId + 1

    setMessagesByChat((currentMessagesByChat) => {
      const currentMessages = currentMessagesByChat[chatId] ?? initialMessages

      return {
        ...currentMessagesByChat,
        [chatId]: [
          ...currentMessages,
          { id: userId, role: 'user', text: payload.message, time, parts: payload.parts, attachments: payload.attachments },
          { id: assistantId, role: 'assistant', text: assistantThinkingText, time, activities: [], timelineParts: [], streaming: true },
        ],
      }
    })

    void (async () => {
      try {
        const conversationId = await ensureConversationId()

        if (!conversationId) {
          updateAssistantMessage(assistantId, backendUnavailableReply)
          return
        }

        const result = await sendConversationMessage({
          conversationId,
          text: payload.message,
          parts: payload.parts,
          approvalMode: payload.approvalMode,
          modelId: payload.modelId,
          goalId: payload.goalId,
        })

        if (!result) {
          updateAssistantMessage(assistantId, backendUnavailableReply)
          return
        }

        const resultThreadId = result.threadId ?? conversationId
        refreshActiveChatTitle(resultThreadId)

        const immediateText = result.assistantMessage?.text ?? result.finalText

        if (immediateText && !result.runId) {
          updateAssistantMessage(assistantId, immediateText)
        }

        if (!result.runId) {
          if (!immediateText) {
            updateAssistantMessage(assistantId, backendUnavailableReply)
          }
          return
        }

        const runId = result.runId
        updateAssistantRunScope(assistantId, runId)
        registerActiveRun(chatId, {
          runId,
          threadId: resultThreadId,
          assistantId,
        })
        let sawDelta = false

        const cleanup = streamRun(resultThreadId, runId, {
          onDelta: (delta) => {
            sawDelta = true
            enqueueSmoothAssistantText(assistantId, delta)
          },
          onEvent: (event) => handleRunEvent(event, assistantId),
          onDone: () => {
            completeSmoothAssistantText(assistantId)
            refreshAssistantActivities(resultThreadId)
            clearActiveRun(chatId, runId)
            if (!sawDelta && immediateText) {
              updateAssistantMessage(assistantId, immediateText)
            }
            refreshActiveChatTitle(resultThreadId)
          },
          onError: () => {
            completeSmoothAssistantText(assistantId)
            refreshAssistantActivities(resultThreadId)
            clearActiveRun(chatId, runId)
            if (!sawDelta) {
              updateAssistantMessage(assistantId, immediateText || backendUnavailableReply)
            }
            refreshActiveChatTitle(resultThreadId)
          },
        })
        registerRunStreamCleanup(chatId, runId, cleanup)
      } catch {
        updateAssistantMessage(assistantId, backendUnavailableReply)
      }
    })()
  }

  const handleCompact = async (payload: { modelId?: string }) => {
    const chatId = activeChat.id
    if (activeRunsByChat[chatId]) {
      return
    }

    const assistantId = createClientMessageId()

    setMessagesByChat((currentMessagesByChat) => {
      const currentMessages = currentMessagesByChat[chatId] ?? initialMessages

      return {
        ...currentMessagesByChat,
        [chatId]: [
          ...currentMessages,
          { id: assistantId, role: 'assistant', text: 'Compacting context...', time: formatMessageTime(), activities: [], timelineParts: [], streaming: true },
        ],
      }
    })

    try {
      const conversationId = await ensureConversationId()

      if (!conversationId) {
        updateAssistantMessage(assistantId, backendUnavailableReply)
        return
      }

      const result = await compactConversation(conversationId, payload)

      if (!result?.ok) {
        updateAssistantMessage(assistantId, 'Context compaction failed.')
        return
      }

      const compaction = result.compaction
      const detail = compaction
        ? [
            `covered ${compaction.coveredMessageCount ?? 0} messages`,
            `retained ${compaction.retainedMessageCount ?? 0}`,
            `replacement ${compaction.replacementMessageCount ?? 0}`,
            `window ${compaction.windowId ?? '-'}`,
          ].join(', ')
        : 'completed'

      updateAssistantMessage(assistantId, `Context compacted: ${detail}.`)
      const resultThreadId = result.threadId ?? conversationId
      const loadedEvents = await loadConversationEvents(resultThreadId)
      const loadedContextUsage = deriveContextUsageFromEvents(loadedEvents)

      if (loadedContextUsage) {
        setContextUsageByChat((currentUsageByChat) => ({
          ...currentUsageByChat,
          [chatId]: loadedContextUsage,
        }))
      }

      refreshAssistantActivities(resultThreadId)
      refreshActiveChatTitle(resultThreadId)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      updateAssistantMessage(
        assistantId,
        /enough compactable history/i.test(message)
          ? 'Context is still small. There is not enough earlier history to compact yet.'
          : message || backendUnavailableReply,
      )
    }
  }

  const handleStopRun = () => {
    const chatId = activeChat.id
    const run = activeRunsByChat[chatId]
    if (!run || run.stopping) {
      return
    }

    setActiveRunStopping(chatId, run.runId, true)
    void (async () => {
      try {
        const stopped = await stopRun(run.runId)
        if (!stopped) {
          throw new Error(`Backend did not acknowledge stop for run ${run.runId}.`)
        }

        const cleanup = runStreamCleanupsRef.current.get(runStreamKey(chatId, run.runId))
        cleanup?.()
        completeSmoothAssistantText(run.assistantId)
        refreshAssistantActivities(run.threadId)
        clearActiveRun(chatId, run.runId)
      } catch (error) {
        console.error('Failed to stop run.', error)
        setActiveRunStopping(chatId, run.runId, false)
      }
    })()
  }

  return (
    <main className="main-chat">
      <header className="chat-header">
        <div className="conversation-tab">
          <span>{activeChat.title}</span>
        </div>
        <div className="chat-more-wrap">
          <button
            className={`icon-ghost chat-more-button ${chatMenuOpen ? 'active' : ''}`}
            type="button"
            aria-label={`${activeChat.title} more actions`}
            aria-haspopup="menu"
            aria-expanded={chatMenuOpen}
            onClick={() => setChatMenuOpen((open) => !open)}
          >
            <MoreHorizontal size={17} />
          </button>

          <AnimatePresence>
            {chatMenuOpen ? (
              <motion.div
                className="chat-action-menu"
                role="menu"
                initial={{ opacity: 1, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 1, y: -4, scale: 0.98 }}
                transition={{ duration: 0.12, ease: 'easeOut' }}
              >
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><Pin size={14} />Pin chat</span>
                  <kbd>Ctrl+Alt+P</kbd>
                </button>
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><Edit3 size={14} />Rename chat</span>
                  <kbd>Ctrl+Alt+R</kbd>
                </button>
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><Archive size={14} />Archive chat</span>
                  <kbd>Ctrl+Shift+A</kbd>
                </button>
                <div className="chat-menu-divider" />
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><MessageSquarePlus size={14} />Open side chat</span>
                  <kbd>Ctrl+Alt+S</kbd>
                </button>
                <button className="chat-menu-item has-submenu" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><Copy size={14} />Copy</span>
                  <ChevronRight size={14} />
                </button>
                <button className="chat-menu-item has-submenu" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><GitBranch size={14} />Branch</span>
                  <ChevronRight size={14} />
                </button>
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><Clock size={14} />Add automation...</span>
                </button>
                <div className="chat-menu-divider" />
                <button className="chat-menu-item" type="button" role="menuitem" onClick={() => setChatMenuOpen(false)}>
                  <span><ExternalLink size={14} />Open in new window</span>
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </header>

      <section className="chat-canvas" aria-label={`${activeChat.title} content`}>
        <ChatTranscript
          messages={messages}
          conversationKey={activeChat.id}
          activeAssistantMessageId={activeRun?.assistantId}
        />

        <Composer
          onSend={handleSend}
          onCompact={handleCompact}
          goal={visibleAttachedGoal}
          onCreateGoal={handleCreateGoal}
          onToggleGoalPaused={handleToggleGoalPaused}
          onContinueGoal={handleContinueGoal}
          onClearGoal={handleClearGoal}
          contextUsage={contextUsage}
          running={Boolean(activeRun)}
          stopping={Boolean(activeRun?.stopping)}
          onStop={handleStopRun}
          pendingApprovals={visiblePendingApprovals}
          onApprovalDecision={handleApprovalDecision}
          systemStatus={approvalSyncIssue}
        />
      </section>
    </main>
  )
}

export { MainChat }
