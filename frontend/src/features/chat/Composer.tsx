import type { ChangeEvent, CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  Cpu,
  Edit3,
  ExternalLink,
  FilePlus2,
  FolderInput,
  Gauge,
  MessagesSquare,
  Mic,
  PackagePlus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SendHorizontal,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react'
import {
  fetchProviderModels,
  loadModelGroups,
  loadProviderConnections,
  saveProviderConnection,
  testProviderConnection,
  type ApprovalDecision,
  type UiProviderConnection,
  type UiProviderConnectionTestResult,
  type UiProviderModelMetadata,
} from '../../backendApi'
import type { IconType, NavItem } from '../app/appTypes'
import { createContextUsage, describeContextUsage, formatContextPercent, type ContextUsage } from '../context/contextUsage'
import {
  providerFormFromConnection,
  providerMatchesQuery,
  providerModelDisplayFor,
  providerModelMetadataLabel,
  splitProviderLines,
  type ProviderFormState,
} from '../providers/providerDisplay'
import { fileToMessageAttachment, messagePartsFromPayload } from './chatAttachments'
import { MessageAttachmentGrid } from './ChatTranscript'
import type { AttachedGoal, ComposerSendPayload, MessageAttachment, PendingApprovalItem } from './chatTypes'
import { PendingApprovalStack } from './PendingApprovals'

type AttachActionItem = NavItem & { id?: 'goal' | 'file' | 'folder' }

const attachActions: AttachActionItem[] = [
  { id: 'goal', label: 'Goal', icon: Target },
  { id: 'file', label: 'Add file', icon: FilePlus2 },
  { id: 'folder', label: 'Add folder', icon: FolderInput },
  { label: 'Select skill', icon: Sparkles },
  { label: 'Select plugin', icon: PackagePlus },
]

type SlashCommandItem = NavItem & { id?: 'goal' | 'compact'; description: string }

const slashCommandActions: SlashCommandItem[] = [
  { id: 'goal', label: 'Goal', description: 'Create and attach a local goal', icon: Target },
  { label: 'MCP', description: 'Show MCP server status', icon: Code2 },
  { label: 'Personality', description: 'Choose the response style', icon: Gauge },
  { label: 'Code review', description: 'Review pending changes or compare against a branch', icon: ShieldCheck },
  { label: 'Side chat', description: 'Start a side conversation', icon: MessagesSquare },
  { label: 'Init', description: 'Create an AGENTS.md instruction file', icon: FilePlus2 },
  { id: 'compact', label: 'Compact', description: 'Compact this conversation context', icon: Circle },
  { label: 'Feedback', description: 'Send feedback about this chat', icon: ThumbsUp },
  { label: 'Pet', description: 'Wake or hide the desktop pet', icon: Bot },
  { label: 'Fast mode', description: 'Return to standard speed', icon: Activity },
  { label: 'Reasoning mode', description: 'High', icon: Sparkles },
]

const slashSkillActions = ['Skill one', 'Skill two', 'Skill three']
const maxComposerInputRows = 10

type SlashMenuState = {
  query: string
  commands: SlashCommandItem[]
  skills: string[]
}

const matchesSlashQuery = (text: string, query: string) => text.toLocaleLowerCase().includes(query)

const getSlashMenuState = (message: string): SlashMenuState | null => {
  const trimmedMessage = message.trimStart()

  if (!trimmedMessage.startsWith('/')) {
    return null
  }

  const queryText = trimmedMessage.slice(1)

  if (/\s/.test(queryText)) {
    return null
  }

  const query = queryText.toLocaleLowerCase()

  if (!query) {
    return { query, commands: slashCommandActions, skills: slashSkillActions }
  }

  const commands = slashCommandActions.filter(
    (item) => matchesSlashQuery(item.label, query) || matchesSlashQuery(item.description, query),
  )
  const skills = slashSkillActions.filter((skill) => matchesSlashQuery(skill, query) || matchesSlashQuery("Skill", query))

  if (commands.length === 0 && skills.length === 0) {
    return null
  }

  return { query, commands, skills }
}


const approvalModes = [
  { id: 'request_approval', label: 'Request approval' },
  { id: 'auto_review', label: 'Auto review' },
  { id: 'full_access', label: 'Full access' },
] as const

const defaultApprovalMode = approvalModes[0].id
const approvalModeLabel = (modeId: string) =>
  approvalModes.find((mode) => mode.id === modeId)?.label ?? approvalModes[0].label

type ModelGroup = {
  provider: string
  models: string[]
  defaultModel?: string
  modelMetadata?: Record<string, UiProviderModelMetadata>
}

const defaultModelLabel = 'Select model'
const modelVisibilityKey = (provider: string, model: string) => `${provider}::${model}`
const modelVisibilityKeys = (groups: ModelGroup[]) =>
  groups.flatMap((group) => group.models.map((model) => modelVisibilityKey(group.provider, model)))

const modelGroups: ModelGroup[] = []

const MODEL_SELECTION_STORAGE_KEY = 'pando:selected-model:v1'

const readStoredSelectedModel = () => {
  if (typeof window === 'undefined') return undefined
  try {
    const value = window.localStorage.getItem(MODEL_SELECTION_STORAGE_KEY)?.trim()
    return value || undefined
  } catch {
    return undefined
  }
}

const writeStoredSelectedModel = (model: string | undefined) => {
  if (typeof window === 'undefined') return
  try {
    if (model && model !== defaultModelLabel) window.localStorage.setItem(MODEL_SELECTION_STORAGE_KEY, model)
    else window.localStorage.removeItem(MODEL_SELECTION_STORAGE_KEY)
  } catch {
    // Local storage can be unavailable in restricted browser contexts.
  }
}

const firstModelFromGroups = (groups: ModelGroup[]) => groups.find((group) => group.models.length > 0)?.models[0]
const modelExistsInGroups = (groups: ModelGroup[], model: string) =>
  model !== defaultModelLabel && groups.some((group) => group.models.includes(model))
const describeComposerError = (error: unknown) => (error instanceof Error ? error.message : String(error))
const modelMetadataForModel = (groups: ModelGroup[], model: string) => {
  if (!model || model === defaultModelLabel) return undefined
  for (const group of groups) {
    if (!group.models.includes(model)) continue
    const direct = group.modelMetadata?.[model]
    if (direct) return direct
    const matchedKey = Object.keys(group.modelMetadata ?? {}).find((key) => key.toLocaleLowerCase() === model.toLocaleLowerCase())
    if (matchedKey) return group.modelMetadata?.[matchedKey]
  }
  return undefined
}
const contextWindowForModel = (groups: ModelGroup[], model: string) => {
  const contextWindow = modelMetadataForModel(groups, model)?.contextWindow
  return contextWindow && contextWindow > 0 ? contextWindow : undefined
}

function SlashCommandMenu({
  state,
  onSelectCommand,
}: {
  state: SlashMenuState
  onSelectCommand: (item: SlashCommandItem) => void
}) {
  const showSkills = state.skills.length > 0
  const pointerSelectedRef = useRef(false)
  const selectFromPointer = (event: ReactMouseEvent<HTMLButtonElement>, item: SlashCommandItem) => {
    event.preventDefault()
    pointerSelectedRef.current = true
    onSelectCommand(item)
  }
  const selectFromClick = (item: SlashCommandItem) => {
    if (pointerSelectedRef.current) {
      pointerSelectedRef.current = false
      return
    }

    onSelectCommand(item)
  }

  return (
    <motion.div
      className="slash-command-menu"
      initial={{ opacity: 0, y: 12, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.985 }}
      transition={{ duration: 0.18 }}
    >
      <div className="menu-sheen" />
      <div className="slash-command-scroll" role="listbox" aria-label="Slash command menu">
        {state.commands.map((item) => {
          const Icon = item.icon

          return (
            <button
              className="slash-command-row"
              type="button"
              key={item.label}
              onMouseDown={(event) => selectFromPointer(event, item)}
              onClick={() => selectFromClick(item)}
            >
              <span className="slash-command-icon">
                <Icon size={15} />
              </span>
              <span className="slash-command-copy">
                <strong>{item.label}</strong>
                <span>{item.description}</span>
              </span>
            </button>
          )
        })}

        {showSkills ? <div className="slash-section-title">Skills</div> : null}

        {state.skills.map((skill) => (
          <button className="slash-command-row slash-skill-row" type="button" key={skill}>
            <span className="slash-command-icon">
              <PackagePlus size={15} />
            </span>
            <span className="slash-command-copy">
              <strong>{skill}</strong>
              <span>Available skill</span>
            </span>
          </button>
        ))}
      </div>
    </motion.div>
  )
}

function AttachMenu({
  onSelectGoal,
  onSelectFile,
  onSelectFolder,
}: {
  onSelectGoal: () => void
  onSelectFile: () => void
  onSelectFolder: () => void
}) {
  const selectAction = (item: AttachActionItem) => {
    if (item.id === 'goal') {
      onSelectGoal()
    } else if (item.id === 'file') {
      onSelectFile()
    } else if (item.id === 'folder') {
      onSelectFolder()
    }
  }

  return (
    <motion.div
      className="attach-menu"
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.18 }}
    >
      <div className="menu-sheen" />
      {attachActions.map((item) => {
        const Icon = item.icon

        return (
          <button
            className="attach-item"
            type="button"
            key={item.label}
            onClick={() => selectAction(item)}
          >
            <Icon size={16} />
            <span>{item.label}</span>
          </button>
        )
      })}
    </motion.div>
  )
}

function ApprovalMenu({
  open,
  onModeChange,
}: {
  open: boolean
  onModeChange: (mode: string) => void
}) {
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="approval-menu"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.16 }}
        >
          {approvalModes.map((mode) => (
            <button type="button" className="approval-option" key={mode.id} onClick={() => onModeChange(mode.id)}>
              {mode.label}
            </button>
          ))}
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

function ModelMenu({
  query,
  selectedModel,
  modelGroups,
  onQueryChange,
  onSelectModel,
  onAddModel,
  onManageModels,
}: {
  query: string
  selectedModel: string
  modelGroups: ModelGroup[]
  onQueryChange: (query: string) => void
  onSelectModel: (model: string) => void
  onAddModel: () => void
  onManageModels: () => void
}) {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredGroups = modelGroups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) =>
        normalizedQuery ? matchesSlashQuery(`${group.provider} ${model}`, normalizedQuery) : true,
      ),
    }))
    .filter((group) => group.models.length > 0)

  return (
    <motion.div
      className="model-menu"
      role="dialog"
      aria-label="Select model"
      initial={{ opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.985 }}
      transition={{ duration: 0.17 }}
    >
      <div className="menu-sheen" />
      <div className="model-menu-toolbar">
        <label className="model-search">
          <Search size={15} />
          <input
            aria-label="Search models"
            placeholder="Search models"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </label>
        <button className="model-icon-button" type="button" aria-label="Add model" onClick={onAddModel}>
          <Plus size={16} />
        </button>
        <button className="model-icon-button" type="button" aria-label="Model settings" onClick={onManageModels}>
          <SlidersHorizontal size={16} />
        </button>
      </div>

      <div className="model-menu-scroll" role="listbox" aria-label="Model list">
        {filteredGroups.length > 0 ? (
          filteredGroups.map((group) => (
            <div className="model-group" key={group.provider}>
              <div className="model-group-title">{group.provider}</div>
              {group.models.map((model) => {
                const selected = selectedModel === model

                return (
                  <button
                    className={`model-option ${selected ? 'selected' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    key={model}
                    onClick={() => onSelectModel(model)}
                  >
                    <span>{model}</span>
                    {selected ? <Check size={14} /> : null}
                  </button>
                )
              })}
            </div>
          ))
        ) : (
          <div className="model-empty">No matching models</div>
        )}
      </div>
    </motion.div>
  )
}

function ModelManageDialog({
  open,
  modelGroups,
  visibleModelKeys,
  onClose,
  onToggleModel,
  onConnectProvider,
}: {
  open: boolean
  modelGroups: ModelGroup[]
  visibleModelKeys: Set<string> | null
  onClose: () => void
  onToggleModel: (provider: string, model: string) => void
  onConnectProvider: () => void
}) {
  const [query, setQuery] = useState('')

  if (typeof document === 'undefined') {
    return null
  }

  const allKeys = visibleModelKeys ?? new Set(modelVisibilityKeys(modelGroups))
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredGroups = modelGroups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) =>
        normalizedQuery ? matchesSlashQuery(`${group.provider} ${model}`, normalizedQuery) : true,
      ),
    }))
    .filter((group) => group.models.length > 0)

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          className="model-manage-layer"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.div
            className="model-manage-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Manage models"
            initial={{ opacity: 0, y: 18, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.985 }}
            transition={{ duration: 0.18 }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="model-manage-header">
              <div>
                <h2>Manage models</h2>
                <p>Choose which models appear in the model picker.</p>
              </div>
              <div className="model-manage-actions">
                <button className="model-manage-provider" type="button" onClick={onConnectProvider}>
                  <Plus size={14} />
                  <span>Connect provider</span>
                </button>
                <button className="model-manage-close" type="button" aria-label="Close" onClick={onClose}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <label className="model-manage-search">
              <Search size={16} />
              <input
                aria-label="Search models"
                placeholder="Search models"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            <div className="model-manage-list">
              {filteredGroups.length > 0 ? (
                filteredGroups.map((group) => (
                  <section className="model-manage-group" key={group.provider}>
                    <h3>{group.provider}</h3>
                    {group.models.map((model) => {
                      const checked = allKeys.has(modelVisibilityKey(group.provider, model))

                      return (
                        <button
                          className="model-manage-row"
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          key={model}
                          onClick={() => onToggleModel(group.provider, model)}
                        >
                          <span>{model}</span>
                          <span className={`model-switch ${checked ? 'checked' : ''}`} aria-hidden="true">
                            <span />
                          </span>
                        </button>
                      )
                    })}
                  </section>
                ))
              ) : (
                <div className="model-manage-empty">No matching models</div>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  )
}

const providerIconForId = (id: string): IconType => {
  if (id.includes('openrouter')) return ExternalLink
  if (id.includes('vercel')) return PackagePlus
  if (id.includes('deepseek')) return Sparkles
  if (id.includes('minimax')) return Bot
  if (id.includes('google')) return Sparkles
  if (id.includes('openai')) return Sparkles
  if (id.includes('custom')) return SlidersHorizontal
  if (id.includes('302')) return Bot
  if (id.includes('aihub')) return Gauge
  return Activity
}
function ProviderConnectDialog({
  open,
  onClose,
  onProvidersChanged,
}: {
  open: boolean
  onClose: () => void
  onProvidersChanged?: () => void
}) {
  const [providers, setProviders] = useState<UiProviderConnection[]>([])
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const selectedIdRef = useRef<string | undefined>(undefined)
  const [form, setForm] = useState<ProviderFormState>(() => providerFormFromConnection())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<string | undefined>()
  const [providerTestState, setProviderTestState] = useState<'idle' | 'testing' | 'success' | 'failed'>('idle')
  const [providerTestResult, setProviderTestResult] = useState<UiProviderConnectionTestResult | undefined>()
  const [syncingProviderModels, setSyncingProviderModels] = useState(false)
  const [providerModelQuery, setProviderModelQuery] = useState('')
  const [expandedProviderModels, setExpandedProviderModels] = useState<Record<string, boolean>>({})
  const activeProvider = providers.find((provider) => provider.id === selectedId) ?? providers[0]

  const resetProviderEditor = (provider?: UiProviderConnection) => {
    setForm(providerFormFromConnection(provider))
    setStatus(undefined)
    setProviderTestState('idle')
    setProviderTestResult(undefined)
    setProviderModelQuery('')
    setExpandedProviderModels({})
  }

  const selectProvider = (provider?: UiProviderConnection) => {
    selectedIdRef.current = provider?.id
    setSelectedId(provider?.id)
    resetProviderEditor(provider)
  }

  useEffect(() => {
    if (!open) return

    let alive = true

    void Promise.resolve()
      .then(async () => {
        if (!alive) return
        setLoading(true)
        setStatus(undefined)
        const rows = await loadProviderConnections()
        if (!alive) return
        const nextProviders = rows ?? []
        setProviders(nextProviders)
        const currentSelectedId = selectedIdRef.current
        const nextProvider = currentSelectedId
          ? nextProviders.find((provider) => provider.id === currentSelectedId) ?? nextProviders[0]
          : nextProviders[0]
        selectedIdRef.current = nextProvider?.id
        setSelectedId(nextProvider?.id)
        resetProviderEditor(nextProvider)
      })
      .catch((loadError) => {
        if (!alive) return
        setStatus(loadError instanceof Error ? loadError.message : String(loadError))
        setProviders([])
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [open])

  if (typeof document === 'undefined') {
    return null
  }

  const providerGroupsForView = [
    {
      title: 'Popular',
      providers: providers.filter((provider) => provider.popular && providerMatchesQuery(provider, query)),
    },
    {
      title: 'Other',
      providers: providers.filter((provider) => !provider.popular && providerMatchesQuery(provider, query)),
    },
  ].filter((group) => group.providers.length > 0)


  const providerModelRows = splitProviderLines(form.modelsText).map((modelId, index) => providerModelDisplayFor(modelId, index, form.modelMetadata[modelId]))
  const providerModelQueryNormalized = providerModelQuery.trim().toLocaleLowerCase()
  const providerModelRowsForView = providerModelRows.filter((model) => {
    if (!providerModelQueryNormalized) return true

    return [model.name, model.modelId, model.capabilities.join(' ')]
      .join(' ')
      .toLocaleLowerCase()
      .includes(providerModelQueryNormalized)
  })
  const providerVisibleModelCount = providerModelRows.length

  const providerInputFromForm = (overrides: Partial<ProviderFormState> & { save?: boolean } = {}) => {
    const nextForm = { ...form, ...overrides }
    return {
      id: nextForm.id,
      name: nextForm.name,
      baseURL: nextForm.baseURL,
      modelsUrl: nextForm.modelsUrl,
      models: splitProviderLines(nextForm.modelsText),
      enabledModels: nextForm.enabledModels.length > 0 ? nextForm.enabledModels : splitProviderLines(nextForm.modelsText),
      defaultModel: nextForm.defaultModel,
      modelMetadata: nextForm.modelMetadata,
      apiKey: nextForm.apiKey,
      apiKeyEnv: splitProviderLines(nextForm.apiKeyEnvText),
      enabled: nextForm.enabled,
      custom: activeProvider?.custom,
      requiresBaseURL: activeProvider?.requiresBaseURL,
      save: overrides.save,
    }
  }

  const runProviderConnectionTest = async () => {
    if (providerTestState === 'testing') return
    setProviderTestState('testing')
    setProviderTestResult(undefined)
    setStatus(undefined)
    try {
      const result = await testProviderConnection(providerInputFromForm({ save: false }))
      setProviderTestResult(result)
      setProviderTestState(result?.ok ? 'success' : 'failed')
      if (!result?.ok) setStatus(result?.message ?? 'Failed to fetch models.')
    } catch (error) {
      setProviderTestState('failed')
      setProviderTestResult({ ok: false, message: error instanceof Error ? error.message : String(error) })
      setStatus(error instanceof Error ? error.message : String(error))
    }
  }

  const syncProviderModels = async () => {
    if (syncingProviderModels) return
    setSyncingProviderModels(true)
    setStatus(undefined)
    try {
      const response = await fetchProviderModels(providerInputFromForm({ save: true }))
      const result = response?.result
      if (!result?.ok) {
        setProviderTestResult(result)
        setProviderTestState('failed')
        setStatus(result?.message ?? 'Failed to fetch models.')
        return
      }
      const modelIds = result.models?.map((model) => model.id).filter(Boolean) ?? []
      setForm((current) => ({
        ...current,
        modelsText: modelIds.join('\n'),
        enabledModels: modelIds,
        defaultModel: response?.provider?.defaultModel ?? current.defaultModel ?? modelIds[0] ?? '',
        modelMetadata: result.modelMetadata ?? current.modelMetadata,
      }))
      setProviderTestResult(result)
      setProviderTestState('success')
      setStatus('Fetched ' + modelIds.length + ' real model(s).')
      if (response?.provider) await reloadProviders(response.provider.id)
      else onProvidersChanged?.()
    } catch (error) {
      setProviderTestState('failed')
      setProviderTestResult({ ok: false, message: error instanceof Error ? error.message : String(error) })
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setSyncingProviderModels(false)
    }
  }


  const toggleProviderModelExpanded = (modelId: string) => {
    setExpandedProviderModels((current) => ({ ...current, [modelId]: !current[modelId] }))
  }

  const handleProviderModelSummaryKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, modelId: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggleProviderModelExpanded(modelId)
  }

  const toggleProviderModelEnabled = (modelId: string) => {
    setForm((current) => {
      const allModels = splitProviderLines(current.modelsText)
      const currentEnabled = current.enabledModels.length > 0 ? current.enabledModels : allModels
      const isEnabled = currentEnabled.includes(modelId)
      const nextEnabled = isEnabled
        ? currentEnabled.filter((item) => item !== modelId)
        : [...currentEnabled, modelId]

      if (nextEnabled.length === 0) return current

      return {
        ...current,
        enabledModels: nextEnabled,
        defaultModel: nextEnabled.includes(current.defaultModel) ? current.defaultModel : nextEnabled[0],
      }
    })
    setStatus(undefined)
  }

  const updateForm = <K extends keyof ProviderFormState>(key: K, value: ProviderFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
    setStatus(undefined)
  }

  const reloadProviders = async (selectedProviderId?: string) => {
    const rows = (await loadProviderConnections()) ?? []
    setProviders(rows)
    if (selectedProviderId) {
      selectProvider(rows.find((provider) => provider.id === selectedProviderId))
    }
    onProvidersChanged?.()
  }

  const saveConnection = async () => {
    if (saving) return
    const models = splitProviderLines(form.modelsText)

    if (!form.id.trim() || !form.name.trim()) {
      setStatus('Provider ID and display name are required.')
      return
    }
    if (activeProvider?.requiresBaseURL && !form.baseURL.trim()) {
      setStatus('This provider requires a base URL.')
      return
    }
    if (models.length === 0) {
      setStatus('Keep at least one model enabled.')
      return
    }

    setSaving(true)
    try {
      const saved = await saveProviderConnection(providerInputFromForm())
      if (!saved) {
        setStatus('Save failed. Check backend status.')
        return
      }
      setStatus(saved.connected ? 'Provider saved. Model selector updated.' : 'Provider saved. Add an API key or environment variable to connect.')
      await reloadProviders(saved.id)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }



  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          className="provider-dialog-layer"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.div
            className="provider-dialog provider-dialog-real"
            role="dialog"
            aria-modal="true"
            aria-label="Connect provider"
            initial={{ opacity: 0, y: 18, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.985 }}
            transition={{ duration: 0.18 }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="provider-dialog-header">
              <div>
                <h2>Connect provider</h2>
                <p>Manage model providers, API keys, base URLs, and available models.</p>
              </div>
              <button className="provider-dialog-close" type="button" aria-label="Close" onClick={onClose}>
                <X size={16} />
              </button>
            </div>

            <div className="provider-dialog-body">
              <div className="provider-picker-pane">
                <label className="provider-search">
                  <Search size={16} />
                  <input
                    aria-label="Search providers"
                    placeholder="Search providers"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>

                <div className="provider-list provider-list-real">
                  {loading ? <div className="provider-empty">Loading providers...</div> : null}
                  {!loading && providerGroupsForView.length === 0 ? <div className="provider-empty">No matching providers</div> : null}
                  {providerGroupsForView.map((group) => (
                    <section className="provider-group" key={group.title}>
                      <h3>{group.title}</h3>
                      {group.providers.map((provider) => {
                        const ProviderIcon = providerIconForId(provider.id)
                        const selected = activeProvider?.id === provider.id

                        return (
                          <button
                            className={'provider-option ' + (selected ? 'selected' : '')}
                            type="button"
                            key={provider.id}
                            onClick={() => selectProvider(provider)}
                          >
                            <span className="provider-option-icon">
                              <ProviderIcon size={15} />
                            </span>
                            <span className="provider-option-copy">
                              <span className="provider-option-title">
                                {provider.name}
                                {provider.custom ? <span className="provider-option-tag">Custom</span> : null}
                                {provider.connected ? <span className="provider-option-tag connected">Connected</span> : null}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </section>
                  ))}
                </div>
              </div>

              <div className="provider-config-pane">
                {activeProvider ? (
                  <>
                    <div className="provider-config-scroll">
                      <div className="provider-status-row">
                        <span className={'provider-status-pill ' + (activeProvider.connected ? 'connected' : '')}>
                          {activeProvider.connected ? 'Connected' : 'Not connected'}
                        </span>
                        <button
                          className={'provider-enable-switch ' + (form.enabled ? 'enabled' : '')}
                          type="button"
                          role="switch"
                          aria-checked={form.enabled}
                          onClick={() => updateForm('enabled', !form.enabled)}
                        >
                          <span />
                        </button>
                      </div>

                      <div className="provider-form-grid">
                        <label className="provider-field">
                          <span>Provider ID</span>
                          <input
                            value={form.id}
                            readOnly={!activeProvider.custom}
                            onChange={(event) => updateForm('id', event.target.value)}
                          />
                        </label>
                        <label className="provider-field">
                          <span>Display name</span>
                          <input value={form.name} onChange={(event) => updateForm('name', event.target.value)} />
                        </label>
                        <label className="provider-field provider-field-wide">
                          <span>Base URL</span>
                          <input
                            value={form.baseURL}
                            placeholder="https://api.example.com/v1"
                            onChange={(event) => updateForm('baseURL', event.target.value)}
                          />
                        </label>
                        <label className="provider-field provider-field-wide">
                          <span>API Key</span>
                          <input
                            type="password"
                            value={form.apiKey}
                            placeholder={activeProvider.apiKeySet ? 'Saved; leave blank to keep unchanged' : 'sk-...'}
                            onChange={(event) => updateForm('apiKey', event.target.value)}
                          />
                        </label>
                      </div>

                      <div className="provider-actions-inline">
                        <button className="provider-secondary-action" type="button" onClick={runProviderConnectionTest} disabled={providerTestState === 'testing' || syncingProviderModels}>
                          {providerTestState === 'testing' ? 'Testing...' : providerTestState === 'success' ? 'Retest' : providerTestState === 'failed' ? 'Retry connection' : 'Test connection'}
                        </button>
                        <button className="provider-primary-action" type="button" onClick={syncProviderModels} disabled={syncingProviderModels || providerTestState === 'testing'}>
                          {syncingProviderModels ? 'Fetching...' : 'Fetch models'}
                        </button>
                      </div>

                      {providerTestResult ? (
                        <div className={'provider-connection-result ' + (providerTestResult.ok ? '' : 'failed')}>
                          <span className="provider-connection-dot">{providerTestResult.ok ? <Check size={12} /> : <AlertTriangle size={12} />}</span>
                          <div>
                            <strong>{providerTestResult.ok ? 'Connection succeeded' : 'Connection failed'}</strong>
                            <span>
                              {providerTestResult.message ?? (providerTestResult.ok ? 'API key and model endpoint are reachable.' : 'Check the API key, base URL, or models URL.')}
                              {providerTestResult.latencyMs !== undefined ? ' Latency ' + providerTestResult.latencyMs + 'ms.' : ''}
                            </span>
                          </div>
                        </div>
                      ) : null}

                      <section className="provider-model-panel">
                        <div className="provider-model-head">
                          <div>
                            <h4>Model discovery</h4>
                          </div>
                          <span className="provider-discover-badge">{providerVisibleModelCount} shown</span>
                        </div>

                        <div className="provider-model-toolbar">
                          <label className="provider-model-search">
                            <Search size={14} />
                            <input
                              aria-label="Search models"
                              placeholder="Search models"
                              value={providerModelQuery}
                              onChange={(event) => setProviderModelQuery(event.target.value)}
                            />
                          </label>
                        </div>

                        <div className="provider-model-scroll">
                          {providerModelRowsForView.length === 0 ? <div className="provider-empty">No matching models</div> : null}
                          {providerModelRowsForView.map((model, index) => {
                            const expanded = expandedProviderModels[model.id] ?? index === 0
                            const enabled = form.enabledModels.length > 0 ? form.enabledModels.includes(model.modelId) : true
                            const isDefault = model.modelId === form.defaultModel || (!form.defaultModel && index === 0)
                            const priceEntries = [
                              ['Input', model.price?.input],
                              ['Cached input', model.price?.cachedInput],
                              ['Output', model.price?.output],
                            ].filter((entry): entry is [string, string] => Boolean(entry[1]))
                            const hasModelDetails = Boolean(model.contextWindow || priceEntries.length > 0 || model.capabilities.length > 0)

                            return (
                              <article className={'provider-model-card ' + (expanded ? 'open' : '')} key={model.id}>
                                <div
                                  className="provider-model-summary"
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => toggleProviderModelExpanded(model.id)}
                                  onKeyDown={(event) => handleProviderModelSummaryKeyDown(event, model.id)}
                                >
                                  <span className="provider-model-name"><strong>{model.name}</strong><span>{model.modelId}</span></span>
                                  {model.contextWindow ? <span className="provider-model-pill blue">{model.contextWindow}</span> : null}
                                  <span className={'provider-model-pill ' + (isDefault ? 'green' : '')}>{isDefault ? 'Default' : 'Can default'}</span>
                                  <span className={'provider-model-pill ' + (model.metadataStatus === 'complete' ? 'green' : model.metadataStatus === 'unknown' ? 'amber' : '')}>
                                    {providerModelMetadataLabel(model.metadataStatus)}
                                  </span>
                                  <button
                                    className={'provider-model-switch ' + (enabled ? '' : 'off')}
                                    type="button"
                                    role="switch"
                                    aria-checked={enabled}
                                    aria-label={(enabled ? 'Disable ' : 'Enable ') + model.name}
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      toggleProviderModelEnabled(model.modelId)
                                    }}
                                  >
                                    <span />
                                  </button>
                                  {hasModelDetails ? <ChevronRight className="provider-model-chevron" size={14} /> : <span className="provider-model-chevron-spacer" />}
                                </div>

                                {hasModelDetails ? (
                                  <div className="provider-model-details">
                                    <div className="provider-detail-grid">
                                      {model.contextWindow ? (
                                        <div className="provider-detail-box">
                                          <label>Context window</label>
                                          <strong>{model.contextWindow}</strong>
                                        </div>
                                      ) : null}
                                      {priceEntries.length > 0 ? (
                                        <div className="provider-detail-box wide">
                                          <label>Pricing / 1M tokens</label>
                                          <div className="provider-price-row">
                                            {priceEntries.map(([label, value]) => (
                                              <div className="provider-price-cell" key={label}>
                                                <span>{label}</span>
                                                <strong>{value}</strong>
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      ) : null}
                                      {model.capabilities.length > 0 ? (
                                        <div className="provider-detail-box wide">
                                          <label>Capabilities</label>
                                          <div className="provider-cap-row">{model.capabilities.map((capability) => <span className="provider-cap-chip" key={capability}>{capability}</span>)}</div>
                                        </div>
                                      ) : null}
                                    </div>
                                  </div>
                                ) : null}
                              </article>
                            )
                          })}
                        </div>
                      </section>

                      <section className="provider-advanced-section">
                        <button
                          className="provider-advanced-toggle"
                          type="button"
                          onClick={() => setExpandedProviderModels((current) => ({ ...current, __advanced: !current.__advanced }))}
                        >
                          <span>Advanced connection settings</span>
                          <span>{expandedProviderModels.__advanced ? 'Collapse' : 'Expand'}</span>
                        </button>
                        {expandedProviderModels.__advanced ? (
                          <div className="provider-advanced-content">
                            <div className="provider-detail-grid">
                              <div className="provider-detail-box wide"><label>Models URL</label><input value={form.modelsUrl} placeholder="Leave empty to try /models automatically" onChange={(event) => updateForm('modelsUrl', event.target.value)} /></div>
                              <div className="provider-detail-box"><label>Request timeout</label><input value="60 seconds" readOnly /></div>
                              <div className="provider-detail-box"><label>Unknown model policy</label><input value="Hide after fetch" readOnly /></div>
                              <div className="provider-detail-box wide"><label>Pricing enrichment</label><input value="Use the built-in catalog without overriding manual edits" readOnly /></div>
                            </div>
                          </div>
                        ) : null}
                      </section>

                    </div>

                    <div className="provider-config-actions provider-config-actions-sticky">
                      <div className={'provider-save-status ' + (status ? 'show' : '')} role={status ? 'status' : undefined}>
                        {status ? (
                          <>
                            <Check size={13} />
                            <span>{status}</span>
                          </>
                        ) : null}
                      </div>
                      <button className="provider-secondary-action" type="button" onClick={onClose} disabled={saving}>Cancel</button>
                      <button className="provider-secondary-action" type="button" onClick={() => setStatus('Default model updated.')} disabled={saving}>Set default model</button>
                      <button className="provider-primary-action" type="button" onClick={saveConnection} disabled={saving}>
                        {saving ? 'Saving...' : 'Save provider'}
                      </button>
                    </div>
                  </>
                ) : (

                  <div className="provider-empty provider-empty-panel">Select a provider</div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  )
}

function GoalAttachmentCard({
  goal,
  draftText,
  drafting,
  onEdit,
  onDelete,
  onPauseToggle,
  onContinueGoal,
  busy,
  error,
}: {
  goal: AttachedGoal | null
  draftText: string
  drafting: boolean
  onEdit: () => void
  onDelete: () => void
  onPauseToggle: () => void
  onContinueGoal: () => void
  busy?: boolean
  error?: string
}) {
  const summary = drafting ? draftText.trim() || 'Enter a goal, then send' : goal?.text ?? ''
  const paused = Boolean(goal?.paused)
  const statusLabel = error
    ? 'Goal not saved'
    : drafting
      ? 'New goal'
      : paused
        ? 'Paused goal'
        : 'Active goal'
  const stateLabel = busy ? 'Saving' : error ? 'Save failed' : drafting ? 'Drafting' : undefined

  return (
    <motion.div
      className={'goal-attachment-card ' + (drafting ? 'drafting' : '') + ' ' + (paused ? 'paused' : '')}
      initial={{ opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.985 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
    >
      <div className="goal-attachment-icon" aria-hidden="true">
        <Target size={15} />
      </div>
      <div className="goal-attachment-copy">
        <div className="goal-attachment-kicker">
          <span className="goal-attachment-status">{statusLabel}</span>
          <strong className="goal-attachment-text">{summary}</strong>
          {stateLabel ? <span className="goal-attachment-state">{stateLabel}</span> : null}
        </div>
      </div>
      <div className="goal-attachment-actions" aria-label="Goal actions">
        {!drafting && goal ? (
          <>
            <button className="goal-icon-button" type="button" aria-label="Edit goal" title="Edit goal" onClick={onEdit}>
              <Edit3 size={14} />
            </button>
            {!paused ? (
              <button className="goal-icon-button primary" type="button" aria-label="Run goal" title="Run goal" onClick={onContinueGoal} disabled={busy}>
                <RefreshCw size={14} />
              </button>
            ) : null}
            <button
              className={'goal-icon-button ' + (paused ? 'active' : '')}
              type="button"
              aria-label={paused ? 'Resume goal' : 'Pause goal'}
              title={paused ? 'Resume goal' : 'Pause goal'}
              onClick={onPauseToggle}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
          </>
        ) : null}
        <button className="goal-icon-button danger" type="button" aria-label="Delete goal" title="Delete goal" onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      </div>
    </motion.div>
  )
}

export function Composer({
  onSend,
  onCompact,
  goal,
  onCreateGoal,
  onToggleGoalPaused,
  onContinueGoal,
  onClearGoal,
  contextUsage,
  running = false,
  stopping = false,
  onStop,
  pendingApprovals = [],
  onApprovalDecision,
  systemStatus,
}: {
  onSend: (payload: ComposerSendPayload) => void
  onCompact: (input: { modelId?: string }) => Promise<void>
  goal: AttachedGoal | null
  onCreateGoal: (objective: string) => Promise<boolean>
  onToggleGoalPaused: () => Promise<void>
  onContinueGoal: () => Promise<void>
  onClearGoal: () => Promise<void>
  contextUsage?: ContextUsage
  running?: boolean
  stopping?: boolean
  onStop?: () => void
  pendingApprovals?: PendingApprovalItem[]
  onApprovalDecision?: (approvalId: string, decision: ApprovalDecision) => void
  systemStatus?: string
}) {
  const [attachOpen, setAttachOpen] = useState(false)
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [approvalMode, setApprovalMode] = useState<string>(defaultApprovalMode)
  const [modelOpen, setModelOpen] = useState(false)
  const [providerDialogOpen, setProviderDialogOpen] = useState(false)
  const [modelManagerOpen, setModelManagerOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [selectedModel, setSelectedModel] = useState(() => readStoredSelectedModel() ?? defaultModelLabel)
  const [availableModelGroups, setAvailableModelGroups] = useState<ModelGroup[]>(modelGroups)
  const [visibleModelKeys, setVisibleModelKeys] = useState<Set<string> | null>(null)
  const [message, setMessage] = useState('')
  const [selectedAttachments, setSelectedAttachments] = useState<MessageAttachment[]>([])
  const [goalCaptureActive, setGoalCaptureActive] = useState(false)
  const [goalBusy, setGoalBusy] = useState(false)
  const [goalError, setGoalError] = useState<string | undefined>()
  const [modelSyncIssue, setModelSyncIssue] = useState<string | undefined>()
  const composerZoneRef = useRef<HTMLDivElement | null>(null)
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)
  const slashMenuState = goalCaptureActive ? null : getSlashMenuState(message)
  const goalVisible = goalCaptureActive || Boolean(goal)
  const statusMessages = [systemStatus, modelSyncIssue].filter((message): message is string => Boolean(message))
  const statusVisible = statusMessages.length > 0
  const approvalVisible = pendingApprovals.length > 0 && Boolean(onApprovalDecision)
  const canSend = goalCaptureActive ? message.trim().length > 0 : message.trim().length > 0 || selectedAttachments.length > 0
  const selectedModelContextWindow = contextWindowForModel(availableModelGroups, selectedModel)
  const displayedContextUsage = selectedModelContextWindow
    ? createContextUsage({
        usedTokens: contextUsage?.usedTokens ?? 0,
        totalTokens: selectedModelContextWindow,
        estimated: contextUsage?.estimated ?? true,
        source: contextUsage?.source ?? 'model_metadata',
        updatedAtMs: contextUsage?.updatedAtMs,
      })
    : contextUsage
  const contextUsedPercent = displayedContextUsage?.percentUsed ?? 0
  const contextMeterTone = contextUsedPercent >= 90 ? 'full' : contextUsedPercent >= 70 ? 'warning' : 'normal'
  const contextVisualPercent = contextUsedPercent > 0 && contextUsedPercent < 0.75 ? 0.75 : contextUsedPercent
  const contextMeterStyle = { '--context-progress': `${contextVisualPercent}%` } as CSSProperties
  const contextMeterText = describeContextUsage(displayedContextUsage)
  const visibleModelGroups = availableModelGroups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) => {
        if (!visibleModelKeys) {
          return true
        }

        return visibleModelKeys.has(modelVisibilityKey(group.provider, model))
      }),
    }))
    .filter((group) => group.models.length > 0)

  const applyAvailableModelGroups = (groups: ModelGroup[] | undefined) => {
    const nextGroups = groups ?? []

    setAvailableModelGroups(nextGroups)
    setSelectedModel((currentModel) => {
      const storedModel = readStoredSelectedModel()
      const nextModel = storedModel && modelExistsInGroups(nextGroups, storedModel)
        ? storedModel
        : modelExistsInGroups(nextGroups, currentModel)
          ? currentModel
          : firstModelFromGroups(nextGroups) ?? defaultModelLabel

      writeStoredSelectedModel(nextModel === defaultModelLabel ? undefined : nextModel)
      return nextModel
    })
  }

  const refreshAvailableModelGroups = () => {
    void loadModelGroups()
      .then((groups) => {
        setModelSyncIssue(undefined)
        applyAvailableModelGroups(groups)
      })
      .catch((error) => {
        setModelSyncIssue(`Model list is disconnected. ${describeComposerError(error)}`)
      })
  }

  const resizeComposerInput = () => {
    const input = composerInputRef.current
    if (!input) return

    const styles = window.getComputedStyle(input)
    const lineHeight = Number.parseFloat(styles.lineHeight) || 21
    const paddingTop = Number.parseFloat(styles.paddingTop) || 0
    const paddingBottom = Number.parseFloat(styles.paddingBottom) || 0
    const maxHeight = lineHeight * maxComposerInputRows + paddingTop + paddingBottom

    input.style.height = 'auto'
    const nextHeight = Math.min(input.scrollHeight, maxHeight)
    input.style.height = `${nextHeight}px`
    const scrollable = input.scrollHeight > maxHeight
    input.style.overflowY = scrollable ? 'auto' : 'hidden'
    if (scrollable) {
      input.scrollTop = input.scrollHeight
    }
  }

  useEffect(() => {
    let active = true

    void loadModelGroups()
      .then((groups) => {
        if (!active) return
        setModelSyncIssue(undefined)
        applyAvailableModelGroups(groups)
      })
      .catch((error) => {
        if (!active) return
        setModelSyncIssue(`Model list is disconnected. ${describeComposerError(error)}`)
      })

    return () => {
      active = false
    }
  }, [])

  useLayoutEffect(() => {
    resizeComposerInput()
  }, [message, selectedAttachments.length, goalCaptureActive])

  useLayoutEffect(() => {
    const zone = composerZoneRef.current
    const canvas = zone?.closest<HTMLElement>('.chat-canvas')
    if (!zone || !canvas) return

    const updateReservedBottom = () => {
      const zoneHeight = Math.ceil(zone.getBoundingClientRect().height)
      canvas.style.setProperty('--composer-reserved-bottom', `${zoneHeight + 42}px`)
    }

    updateReservedBottom()
    window.addEventListener('resize', updateReservedBottom)

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.removeEventListener('resize', updateReservedBottom)
        canvas.style.removeProperty('--composer-reserved-bottom')
      }
    }

    const observer = new ResizeObserver(updateReservedBottom)
    observer.observe(zone)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateReservedBottom)
      canvas.style.removeProperty('--composer-reserved-bottom')
    }
  }, [])

  const focusComposerInput = () => {
    window.requestAnimationFrame(() => composerInputRef.current?.focus())
  }

  const startGoalCapture = (seedText = '') => {
    setMessage(seedText)
    setGoalCaptureActive(true)
    setGoalError(undefined)
    setAttachOpen(false)
    setModelOpen(false)
    setApprovalOpen(false)
    setProviderDialogOpen(false)
    setModelManagerOpen(false)
    focusComposerInput()
  }

  const deleteGoal = () => {
    setGoalCaptureActive(false)
    setGoalError(undefined)
    setMessage('')
    void onClearGoal().finally(focusComposerInput)
  }

  const toggleGoalPaused = () => {
    void onToggleGoalPaused().finally(focusComposerInput)
  }

  const runGoal = () => {
    void onContinueGoal().finally(focusComposerInput)
  }

  const isGoalSlashCommand = (value: string) => {
    const command = value.trim().replace(/^\/+/, '').toLocaleLowerCase()
    return command === 'goal'
  }

  const isCompactSlashCommand = (value: string) => {
    const command = value.trim().replace(/^\/+/, '').toLocaleLowerCase()
    return command === 'compact'
  }

  const updateMessage = (nextMessage: string) => {
    setMessage(nextMessage)

    if (!goalCaptureActive && nextMessage.trimStart().startsWith("/")) {
      setAttachOpen(false)
      setModelOpen(false)
      setApprovalOpen(false)
      setProviderDialogOpen(false)
      setModelManagerOpen(false)
    }
  }

  const runCompactCommand = async () => {
    setMessage('')
    setSelectedAttachments([])
    setAttachOpen(false)
    setModelOpen(false)
    setApprovalOpen(false)
    setProviderDialogOpen(false)
    setModelManagerOpen(false)

    await onCompact({
      modelId: selectedModel === defaultModelLabel ? undefined : selectedModel,
    })

    focusComposerInput()
  }

  const selectSlashCommand = (item: SlashCommandItem) => {
    if (item.id === 'goal') {
      startGoalCapture('')
      return
    }

    if (item.id === 'compact') {
      void runCompactCommand()
    }
  }

  const openFilePicker = () => {
    setAttachOpen(false)
    setProviderDialogOpen(false)
    setModelManagerOpen(false)
    fileInputRef.current?.click()
  }

  const openFolderPicker = () => {
    setAttachOpen(false)
    setProviderDialogOpen(false)
    setModelManagerOpen(false)
    folderInputRef.current?.click()
  }

  const addPickedFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])

    if (files.length > 0) {
      const attachments = (await Promise.all(files.map((file) => fileToMessageAttachment(file).catch(() => undefined))))
        .filter((attachment): attachment is MessageAttachment => Boolean(attachment))
      setSelectedAttachments((currentAttachments) => [...currentAttachments, ...attachments])
    }

    event.currentTarget.value = ''
    focusComposerInput()
  }

  const removeSelectedAttachment = (attachmentId: string) => {
    setSelectedAttachments((currentAttachments) => {
      const target = currentAttachments.find((attachment) => attachment.id === attachmentId)
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl)
      }

      return currentAttachments.filter((attachment) => attachment.id !== attachmentId)
    })
  }

  const toggleVisibleModel = (provider: string, model: string) => {
    const key = modelVisibilityKey(provider, model)

    setVisibleModelKeys((currentKeys) => {
      const nextKeys = new Set(currentKeys ?? modelVisibilityKeys(availableModelGroups))

      if (nextKeys.has(key)) {
        nextKeys.delete(key)
        if (selectedModel === model) {
          setSelectedModel(defaultModelLabel)
          writeStoredSelectedModel(undefined)
        }
      } else {
        nextKeys.add(key)
      }

      return nextKeys
    })
  }

  const submitMessage = async () => {
    const trimmedMessage = message.trim()

    if (running) {
      return
    }

    if (goalBusy) {
      return
    }

    if (goalCaptureActive) {
      if (!trimmedMessage) {
        return
      }
      setGoalBusy(true)
      setGoalError(undefined)
      const created = await onCreateGoal(trimmedMessage)
      setGoalBusy(false)
      if (!created) {
        setGoalError('goal_save_failed')
        focusComposerInput()
        return
      }
      setGoalCaptureActive(false)
      setMessage('')
      focusComposerInput()
      return
    }

    if (!trimmedMessage && selectedAttachments.length === 0) {
      return
    }

    if (isGoalSlashCommand(trimmedMessage)) {
      startGoalCapture('')
      return
    }

    if (isCompactSlashCommand(trimmedMessage)) {
      await runCompactCommand()
      return
    }

    const outboundAttachments = selectedAttachments
    const parts = messagePartsFromPayload(trimmedMessage, outboundAttachments)

    onSend({
      message: trimmedMessage || 'Attached media',
      approvalMode,
      modelId: selectedModel === defaultModelLabel ? undefined : selectedModel,
      goalId: goal && !goal.paused ? goal.goalId : undefined,
      parts,
      attachments: outboundAttachments,
    })
    setMessage('')
    setSelectedAttachments([])
  }

  return (
    <div
      ref={composerZoneRef}
      className={`composer-zone ${goalVisible ? 'has-goal' : ''} ${statusVisible ? 'has-status' : ''} ${approvalVisible ? 'has-approvals' : ''}`}
    >
      <ProviderConnectDialog
        open={providerDialogOpen}
        onClose={() => setProviderDialogOpen(false)}
        onProvidersChanged={refreshAvailableModelGroups}
      />
      <ModelManageDialog
        open={modelManagerOpen}
        modelGroups={availableModelGroups}
        visibleModelKeys={visibleModelKeys}
        onClose={() => setModelManagerOpen(false)}
        onToggleModel={toggleVisibleModel}
        onConnectProvider={() => {
          setModelManagerOpen(false)
          setProviderDialogOpen(true)
        }}
      />

      <AnimatePresence>
        {slashMenuState ? (
          <SlashCommandMenu state={slashMenuState} onSelectCommand={selectSlashCommand} />
        ) : attachOpen ? (
          <AttachMenu
            onSelectGoal={() => startGoalCapture('')}
            onSelectFile={openFilePicker}
            onSelectFolder={openFolderPicker}
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {goalVisible ? (
          <GoalAttachmentCard
            goal={goal}
            draftText={message}
            drafting={goalCaptureActive}
            onEdit={() => startGoalCapture(goal?.text ?? '')}
            onDelete={deleteGoal}
            onPauseToggle={toggleGoalPaused}
            onContinueGoal={runGoal}
            busy={goalBusy}
            error={goalError}
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {statusVisible ? (
          <motion.div
            className="composer-status-card"
            role="status"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
            <AlertTriangle size={14} />
            <span className="composer-status-copy">
              {statusMessages.map((message) => (
                <span className="composer-status-line" key={message}>
                  {message}
                </span>
              ))}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={addPickedFiles}
      />
      <input
        ref={(element) => {
          folderInputRef.current = element
          if (element) {
            element.setAttribute('webkitdirectory', '')
            element.setAttribute('directory', '')
          }
        }}
        type="file"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={addPickedFiles}
      />

      <div className={`composer ${selectedAttachments.length > 0 ? 'has-attachments' : ''} ${approvalVisible ? 'has-approvals' : ''}`}>
        {approvalVisible && onApprovalDecision ? (
          <PendingApprovalStack approvals={pendingApprovals} onDecision={onApprovalDecision} />
        ) : null}
        <MessageAttachmentGrid attachments={selectedAttachments} compact onRemove={removeSelectedAttachment} />
        <textarea
          ref={composerInputRef}
          className="composer-input"
          aria-label={goalCaptureActive ? 'Goal input' : 'Message input'}
          placeholder={goalCaptureActive ? 'Enter a goal, then send' : 'Ask for a change'}
          rows={1}
          value={message}
          onInput={(event) => updateMessage(event.currentTarget.value)}
          onChange={(event) => updateMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              const firstCommand = slashMenuState?.commands[0]

              if (firstCommand) {
                selectSlashCommand(firstCommand)
                return
              }

              void submitMessage()
            }
          }}
        />

        <div className="composer-controls">
          <button
            className={`round-tool ${attachOpen ? 'active' : ''}`}
            type="button"
            aria-label="Add"
            onClick={() => {
              setAttachOpen((value) => {
                const nextOpen = !value

                if (nextOpen) {
                  setApprovalOpen(false)
                  setModelOpen(false)
                  setProviderDialogOpen(false)
                  setModelManagerOpen(false)
                }

                return nextOpen
              })
            }}
          >
            <Plus size={18} />
          </button>

          <div className="approval-wrap">
            <button
              className={`approval-trigger ${approvalOpen ? 'active' : ''}`}
              type="button"
              onClick={() => {
                setApprovalOpen((value) => {
                  const nextOpen = !value

                  if (nextOpen) {
                    setAttachOpen(false)
                    setModelOpen(false)
                    setProviderDialogOpen(false)
                    setModelManagerOpen(false)
                  }

                  return nextOpen
                })
              }}
            >
              <Gauge size={14} />
              <span>{approvalModeLabel(approvalMode)}</span>
              <ChevronDown size={13} />
            </button>
            <ApprovalMenu
              open={approvalOpen}
              onModeChange={(mode) => {
                setApprovalMode(mode)
                setApprovalOpen(false)
              }}
            />
          </div>

          <div className="model-wrap">
            <button
              className={`model-button ${modelOpen ? 'active' : ''}`}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={modelOpen}
              onClick={() => {
                setModelOpen((value) => {
                  const nextOpen = !value

                  if (nextOpen) {
                    setAttachOpen(false)
                    setApprovalOpen(false)
                    setProviderDialogOpen(false)
                    setModelManagerOpen(false)
                  }

                  return nextOpen
                })
              }}
            >
              <Cpu size={14} />
              <span>{selectedModel}</span>
              <ChevronDown size={13} />
            </button>
            <AnimatePresence>
              {modelOpen ? (
                <ModelMenu
                  query={modelQuery}
                  selectedModel={selectedModel}
                  modelGroups={visibleModelGroups}
                  onQueryChange={setModelQuery}
                  onSelectModel={(model) => {
                    setSelectedModel(model)
                    writeStoredSelectedModel(model)
                    setModelQuery('')
                    setModelOpen(false)
                  }}
                  onAddModel={() => {
                    setModelOpen(false)
                    setModelQuery('')
                    setProviderDialogOpen(true)
                  }}
                  onManageModels={() => {
                    setModelOpen(false)
                    setModelQuery('')
                    setProviderDialogOpen(false)
                    setModelManagerOpen(true)
                  }}
                />
              ) : null}
            </AnimatePresence>
          </div>

          <div
            className={`context-meter ${contextMeterTone}`}
            style={contextMeterStyle}
            tabIndex={0}
            aria-label={
              displayedContextUsage?.percentUsed !== undefined
                ? `Context usage, ${formatContextPercent(contextUsedPercent)}% used`
                : 'Context usage is waiting for backend events'
            }
          >
            <span className="context-meter-ring" aria-hidden="true">
              <span className="context-meter-core" />
            </span>
            <span className="context-tooltip">{contextMeterText}</span>
          </div>

          <button className="mic-button" type="button" aria-label="Voice input">
            <Mic size={16} />
          </button>

          <button
            className={`send-button ${running ? 'stop' : ''}`}
            type="button"
            aria-label={running ? (stopping ? 'Stopping generation' : 'Stop generation') : 'Send'}
            title={running ? (stopping ? 'Stopping generation' : 'Stop generation') : 'Send'}
            disabled={running ? stopping : !canSend}
            onClick={running ? onStop : submitMessage}
          >
            {running ? <Square className="stop-icon" size={13} fill="currentColor" strokeWidth={2.4} /> : <SendHorizontal size={17} />}
          </button>
        </div>
      </div>
    </div>
  )
}
