import type {
  ProviderConnectionInput,
  UiModelGroup,
  UiProviderConnection,
  UiProviderConnectionTestResult,
  UiProviderModelMetadata,
  UiProviderModelPrice,
  UiProviderModelsFetchResult,
} from './types'
import { asArray, asNumber, asString, firstArray, isRecord, jsonRequest, unwrapData } from './core'

export const normalizeModels = (value: unknown): UiModelGroup[] | undefined => {
  const data = unwrapData(value)
  const source = isRecord(data) ? data.modelGroups ?? data.providers ?? data.models : data
  const rows = asArray(source)

  if (rows.length === 0) {
    return undefined
  }

  const groups = rows
    .map((row): UiModelGroup | undefined => {
      if (typeof row === 'string') {
        return { provider: 'Custom', models: [row] }
      }

      if (!isRecord(row)) {
        return undefined
      }

      const provider = asString(row.provider) ?? asString(row.name) ?? asString(row.id)
      const models = asArray(row.models)
        .map((model) => {
          if (typeof model === 'string') {
            return model
          }

          if (isRecord(model)) {
            return asString(model.label) ?? asString(model.name) ?? asString(model.id)
          }

          return undefined
        })
        .filter((model): model is string => Boolean(model))

      if (!provider || models.length === 0) {
        return undefined
      }

      return {
        provider,
        models,
        defaultModel: asString(row.defaultModel),
        modelMetadata: normalizeProviderModelMetadataMap(row.modelMetadata),
      }
    })
    .filter((group): group is UiModelGroup => Boolean(group))

  return groups.length > 0 ? groups : undefined
}

const normalizeProviderModelPrice = (value: unknown): UiProviderModelPrice | undefined => {
  if (!isRecord(value)) return undefined
  const price = {
    input: asNumber(value.input),
    cachedInput: asNumber(value.cachedInput),
    output: asNumber(value.output),
  }
  return price.input === undefined && price.cachedInput === undefined && price.output === undefined ? undefined : price
}

const normalizeProviderModelMetadata = (value: unknown): UiProviderModelMetadata | undefined => {
  if (!isRecord(value)) return undefined
  return {
    modelId: asString(value.modelId),
    displayName: asString(value.displayName),
    contextWindow: asNumber(value.contextWindow),
    outputWindow: asNumber(value.outputWindow),
    price: normalizeProviderModelPrice(value.price),
    capabilities: asArray(value.capabilities).map((item) => (typeof item === 'string' ? item : undefined)).filter(Boolean) as string[],
    metadataStatus: value.metadataStatus === 'complete' || value.metadataStatus === 'partial' || value.metadataStatus === 'unknown' ? value.metadataStatus : undefined,
    status: asString(value.status),
    ownedBy: asString(value.ownedBy),
    source: asString(value.source),
    updatedAtMs: asNumber(value.updatedAtMs),
  }
}

const normalizeProviderModelMetadataMap = (value: unknown): Record<string, UiProviderModelMetadata> | undefined => {
  if (!isRecord(value)) return undefined
  const entries = Object.entries(value)
    .map(([key, row]) => [key, normalizeProviderModelMetadata(row)] as const)
    .filter((entry): entry is readonly [string, UiProviderModelMetadata] => Boolean(entry[1]))
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

const normalizeProviderConnectionTestResult = (value: unknown): UiProviderConnectionTestResult | undefined => {
  if (!isRecord(value)) return undefined
  return {
    ok: value.ok === true,
    status: asString(value.status),
    message: asString(value.message),
    latencyMs: asNumber(value.latencyMs),
    modelCount: asNumber(value.modelCount),
    endpoint: asString(value.endpoint),
    errorCategory: asString(value.errorCategory),
    httpStatus: asNumber(value.httpStatus),
    detail: asString(value.detail),
  }
}

const normalizeProviderModelsFetchResult = (value: unknown): UiProviderModelsFetchResult | undefined => {
  if (!isRecord(value)) return undefined
  const base = normalizeProviderConnectionTestResult(value) ?? { ok: value.ok === true }
  return {
    ...base,
    models: asArray(value.models)
      .map((model) => {
        if (typeof model === 'string') return { id: model }
        if (isRecord(model)) {
          const id = asString(model.id)
          return id ? { id, ownedBy: asString(model.ownedBy) } : undefined
        }
        return undefined
      })
      .filter((model): model is { id: string; ownedBy?: string } => Boolean(model)),
    modelMetadata: normalizeProviderModelMetadataMap(value.modelMetadata),
    catalogStale: Boolean(value.catalogStale),
  }
}

const normalizeProviderConnection = (value: unknown): UiProviderConnection | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const id = asString(value.id)
  const name = asString(value.name) ?? id
  const models = asArray(value.models)
    .map((model) => (typeof model === 'string' ? model.trim() : isRecord(model) ? asString(model.id) ?? asString(model.name) : undefined))
    .filter((model): model is string => Boolean(model))

  if (!id || !name) {
    return undefined
  }

  return {
    id,
    name,
    description: asString(value.description),
    baseURL: asString(value.baseURL),
    models,
    enabledModels: asArray(value.enabledModels).map((item) => (typeof item === 'string' ? item : undefined)).filter(Boolean) as string[],
    defaultModel: asString(value.defaultModel),
    modelMetadata: normalizeProviderModelMetadataMap(value.modelMetadata),
    modelsUrl: asString(value.modelsUrl),
    lastConnectionTest: normalizeProviderConnectionTestResult(value.lastConnectionTest),
    lastModelSync: normalizeProviderModelsFetchResult(value.lastModelSync),
    enabled: value.enabled !== false,
    authType: asString(value.authType),
    apiKeyEnv: asArray(value.apiKeyEnv).map((item) => (typeof item === 'string' ? item : undefined)).filter(Boolean) as string[],
    apiKeySet: Boolean(value.apiKeySet),
    connected: Boolean(value.connected),
    builtin: Boolean(value.builtin),
    popular: Boolean(value.popular),
    custom: Boolean(value.custom),
    requiresBaseURL: Boolean(value.requiresBaseURL),
    updatedAtMs: asNumber(value.updatedAtMs),
  }
}


export async function loadProviderConnections(): Promise<UiProviderConnection[] | undefined> {
  const response = await jsonRequest<unknown>('/api/providers/connections')
  const data = unwrapData(response)
  const rows = firstArray(isRecord(data) ? data.providers : undefined, data)
    .map(normalizeProviderConnection)
    .filter((provider): provider is UiProviderConnection => Boolean(provider))

  return rows.length > 0 ? rows : undefined
}

export async function saveProviderConnection(input: ProviderConnectionInput): Promise<UiProviderConnection | undefined> {
  const response = await jsonRequest<unknown>('/api/providers/connections', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  const data = unwrapData(response)
  const provider = isRecord(data) && 'provider' in data ? data.provider : data

  return normalizeProviderConnection(provider)
}

export async function testProviderConnection(input: ProviderConnectionInput): Promise<UiProviderConnectionTestResult | undefined> {
  const response = await jsonRequest<unknown>('/api/providers/connections/test', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  const data = unwrapData(response)
  const result = isRecord(data) && 'result' in data ? data.result : data

  return normalizeProviderConnectionTestResult(result)
}

export async function fetchProviderModels(input: ProviderConnectionInput): Promise<{ provider?: UiProviderConnection; result?: UiProviderModelsFetchResult } | undefined> {
  const response = await jsonRequest<unknown>('/api/providers/connections/fetch-models', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  const data = unwrapData(response)
  if (!isRecord(data)) return undefined

  return {
    provider: normalizeProviderConnection(data.provider),
    result: normalizeProviderModelsFetchResult(data.result),
  }
}

export async function deleteProviderConnection(id: string): Promise<boolean> {
  const response = await jsonRequest<unknown>(`/api/providers/connections/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  const data = unwrapData(response)

  return isRecord(data) ? data.ok === true : response !== undefined
}


export async function loadModelGroups(): Promise<UiModelGroup[] | undefined> {
  const response = await jsonRequest<unknown>('/api/models')
  return normalizeModels(response)
}
