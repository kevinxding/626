import type { UiProviderConnection, UiProviderModelMetadata } from '../../backendApi'

export type ProviderFormState = {
  id: string
  name: string
  baseURL: string
  modelsUrl: string
  apiKey: string
  apiKeyEnvText: string
  modelsText: string
  enabledModels: string[]
  defaultModel: string
  modelMetadata: Record<string, UiProviderModelMetadata>
  enabled: boolean
}

export type ProviderModelPrice = {
  input?: string
  cachedInput?: string
  output?: string
}

export type ProviderModelDisplay = {
  id: string
  name: string
  modelId: string
  contextWindow?: string
  metadataStatus: 'complete' | 'partial' | 'unknown'
  capabilities: string[]
  price?: ProviderModelPrice
}

export const splitProviderLines = (value: string) =>
  value
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean)

export const providerFormFromConnection = (provider?: UiProviderConnection): ProviderFormState => ({
  id: provider?.id ?? 'custom',
  name: provider?.name ?? 'Custom',
  baseURL: provider?.baseURL ?? '',
  modelsUrl: provider?.modelsUrl ?? '',
  apiKey: '',
  apiKeyEnvText: provider?.apiKeyEnv?.join(', ') ?? '',
  modelsText: provider?.models?.join('\n') ?? 'custom-model',
  enabledModels: provider?.enabledModels ?? provider?.models ?? [],
  defaultModel: provider?.defaultModel ?? provider?.models?.[0] ?? '',
  modelMetadata: provider?.modelMetadata ?? {},
  enabled: provider?.enabled !== false,
})

export const providerMatchesQuery = (provider: UiProviderConnection, query: string) => {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (!normalizedQuery) return true

  return [provider.name, provider.id, provider.description, provider.baseURL, provider.models.join(' ')]
    .join(' ')
    .toLocaleLowerCase()
    .includes(normalizedQuery)
}

const titleCaseModelName = (modelId: string) =>
  modelId
    .split(/[/_:-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')

const formatProviderContextWindow = (value?: number) => {
  if (!value) return undefined
  return value >= 1000 ? Math.round(value / 1000) + 'K' : String(value)
}

const formatProviderPrice = (value?: number) => {
  if (value === undefined) return undefined
  return '$' + value.toFixed(value >= 1 ? 2 : 3)
}

export const providerModelDisplayFor = (
  modelId: string,
  index: number,
  metadata?: UiProviderModelMetadata,
): ProviderModelDisplay => {
  const name = metadata?.displayName ?? titleCaseModelName(modelId || 'Model ' + (index + 1))
  const contextWindow = formatProviderContextWindow(metadata?.contextWindow)
  const capabilities = metadata?.capabilities && metadata.capabilities.length > 0 ? metadata.capabilities : []
  const metadataStatus = metadata?.metadataStatus ?? (metadata?.contextWindow || metadata?.price || capabilities.length > 0 ? 'partial' : 'unknown')

  return {
    id: modelId || 'model-' + index,
    name,
    modelId: modelId || 'model-' + (index + 1),
    contextWindow,
    metadataStatus,
    capabilities,
    price: metadata?.price
      ? {
          input: formatProviderPrice(metadata.price.input),
          cachedInput: formatProviderPrice(metadata.price.cachedInput),
          output: formatProviderPrice(metadata.price.output),
        }
      : undefined,
  }
}

export const providerModelMetadataLabel = (status: ProviderModelDisplay['metadataStatus']) => {
  if (status === 'complete') return 'Complete'
  if (status === 'partial') return 'Partial'
  return 'Needs review'
}
