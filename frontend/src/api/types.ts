export type UiProjectChat = {
  id?: string
  name: string
  pinned?: boolean
  updatedAtMs?: number
}

export type UiProject = {
  id?: string
  name: string
  chats: UiProjectChat[]
}

export type UiConversation = {
  id?: string
  name: string
  pinned?: boolean
  updatedAtMs?: number
}

export type UiPinnedItem = {
  id: string
  kind: 'project' | 'chat'
  sourceId?: string
  sourceName: string
  label: string
}

export type UiModelGroup = {
  provider: string
  models: string[]
  defaultModel?: string
  modelMetadata?: Record<string, UiProviderModelMetadata>
}

export type UiProviderModelPrice = {
  input?: number
  cachedInput?: number
  output?: number
}

export type UiProviderModelMetadata = {
  modelId?: string
  displayName?: string
  contextWindow?: number
  outputWindow?: number
  price?: UiProviderModelPrice
  capabilities?: string[]
  metadataStatus?: 'complete' | 'partial' | 'unknown'
  status?: string
  ownedBy?: string
  source?: string
  updatedAtMs?: number
}

export type UiProviderConnectionTestResult = {
  ok: boolean
  status?: string
  message?: string
  latencyMs?: number
  modelCount?: number
  endpoint?: string
  errorCategory?: string
  httpStatus?: number
  detail?: string
}

export type UiProviderModelsFetchResult = UiProviderConnectionTestResult & {
  models?: Array<{ id: string; ownedBy?: string }>
  modelMetadata?: Record<string, UiProviderModelMetadata>
  catalogStale?: boolean
}

export type UiProviderConnection = {
  id: string
  name: string
  description?: string
  baseURL?: string
  models: string[]
  enabledModels?: string[]
  defaultModel?: string
  modelMetadata?: Record<string, UiProviderModelMetadata>
  modelsUrl?: string
  lastConnectionTest?: UiProviderConnectionTestResult
  lastModelSync?: UiProviderModelsFetchResult
  enabled: boolean
  authType?: string
  apiKeyEnv?: string[]
  apiKeySet?: boolean
  connected?: boolean
  builtin?: boolean
  popular?: boolean
  custom?: boolean
  requiresBaseURL?: boolean
  updatedAtMs?: number
}

export type ProviderConnectionInput = {
  id: string
  name?: string
  description?: string
  baseURL?: string
  models?: string[]
  enabledModels?: string[]
  defaultModel?: string
  modelMetadata?: Record<string, UiProviderModelMetadata>
  modelsUrl?: string
  lastConnectionTest?: UiProviderConnectionTestResult
  lastModelSync?: UiProviderModelsFetchResult
  enabled?: boolean
  apiKey?: string
  apiKeyEnv?: string[]
  custom?: boolean
  requiresBaseURL?: boolean
  save?: boolean
}

export type UiGatewayChannel = {
  id: string
  kind: 'feishu' | 'lark'
  enabled: boolean
  domain?: string
  appId?: string
  appSecretSet?: boolean
  allowedUsers?: string[]
  allowAllUsers?: boolean
  allowGroupMessages?: boolean
  groupSessionsPerUser?: boolean
  status?: string
  statusUpdatedAtMs?: number
  error?: string
  updatedAtMs?: number
}

export type GatewayChannelInput = {
  id: string
  kind: 'feishu' | 'lark'
  enabled?: boolean
  domain?: string
  appId?: string
  appSecret?: string
  allowedUsers?: string[] | string
  allowAllUsers?: boolean
  allowGroupMessages?: boolean
  groupSessionsPerUser?: boolean
}

export type UiMcpServerCheck = {
  ok?: boolean
  kind?: string
  command?: string
  value?: string
  resolvedPath?: string
  message?: string
}

export type UiMcpServer = {
  id: string
  name: string
  enabled: boolean
  status: string
  command: string
  args: string[]
  startupTimeoutSec?: number
  messageFormat?: string
  commandCheck?: UiMcpServerCheck
  entryCheck?: UiMcpServerCheck
}

export type UiMcpServersSnapshot = {
  configPath?: string
  count: number
  servers: UiMcpServer[]
}
export type UiChatMessage = {
  id: number
  role: 'user' | 'assistant'
  text: string
  time: string
  runId?: string
  turnId?: string
  parts?: UiMessagePart[]
  attachments?: UiMessageAttachment[]
}

export type UiMessagePart =
  | { type: 'text'; text: string }
  | {
      type: 'file'
      mediaId?: string
      url?: string
      dataUrl?: string
      filename: string
      mime: string
      sizeBytes: number
      source?: string
    }

export type UiMessageAttachment = {
  id: string
  name: string
  size: number
  mimeType: string
  previewUrl?: string
  path?: string
}

export type WorkspaceSnapshot = {
  pinnedItems?: UiPinnedItem[]
  projects?: UiProject[]
  chats?: UiConversation[]
  modelGroups?: UiModelGroup[]
}

export type SendMessageInput = {
  conversationId: string
  text: string
  parts?: UiMessagePart[]
  approvalMode?: string
  modelId?: string
  goalId?: string
}

export type SendMessageResult = {
  runId?: string
  threadId?: string
  userMessage?: UiChatMessage
  assistantMessage?: UiChatMessage
  finalText?: string
}

export type CompactConversationResult = {
  ok: boolean
  threadId?: string
  compaction?: {
    compactionId?: string
    status?: string
    trigger?: string
    reason?: string
    phase?: string
    windowId?: number
    coveredMessageCount?: number
    retainedMessageCount?: number
    replacementMessageCount?: number
    retainedUserMessageCount?: number
    summaryChars?: number
    inputEstimatedChars?: number
  }
}

export type AgentRunEvent = Record<string, unknown>

export type ApprovalDecision = 'approve_once' | 'approve_always' | 'reject'

export type ApprovalDecisionResult = {
  ok?: boolean
  approvalId?: string
  decision?: ApprovalDecision
}

export type PendingApprovalSummary = {
  approvalId: string
}

export type ContinueGoalResult = {
  ok?: boolean
  runId?: string
  threadId?: string
  summary?: UiGoalSummary
}

export type UiGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete'

export type UiGoalSummary = {
  id: string
  threadId?: string
  goalId?: string
  title: string
  objective: string
  status: UiGoalStatus
  tokenBudget?: number
  tokensUsed?: number
  timeUsedSeconds?: number
  progressPercent: number
  requirementCount: number
  completedRequirementCount: number
  blockerCount: number
  updatedAtMs?: number
}

export type HeartbeatTaskInput = {
  name: string
  schedule: string
  content: string
  actionType: string
  target: string
  retryCount: number
  retryIntervalMinutes: number
}

export type UiHeartbeatTask = {
  id?: string
  name: string
  schedule: string
  summary: string
  target: string
  status?: string
  lastRunAt?: string
  nextRunAt?: string
}

export type UiHeartbeatHistoryRow = {
  id?: string
  jobId?: string
  runId?: string
  time: string
  status: string
  duration: string
  summary: string
}

export type UiHeartbeatException = {
  id?: string
  jobId?: string
  runId?: string
  name: string
  type: string
  time: string
  status: string
}

export type HeartbeatSnapshot = {
  running?: boolean
  tasks?: UiHeartbeatTask[]
  history?: UiHeartbeatHistoryRow[]
  exceptions?: UiHeartbeatException[]
}
