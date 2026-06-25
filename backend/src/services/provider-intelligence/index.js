import fs from "node:fs/promises";

const DEFAULT_TIMEOUT_MS = 15000;
const ERROR_BODY_MAX_CHARS = 512;
const MODELS_DEV_URL = "https://models.dev/api.json";
const MODELS_DEV_CACHE_MAX_AGE_MS = 60 * 60 * 1000;

const COMPAT_SUFFIXES = [
  "/api/claudecode",
  "/api/anthropic",
  "/apps/anthropic",
  "/api/coding",
  "/claudecode",
  "/anthropic",
  "/step_plan",
  "/coding",
  "/claude",
];

export class ProviderIntelligenceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "ProviderIntelligenceError";
    this.category = options.category ?? "provider_error";
    this.status = options.status;
    this.endpoint = options.endpoint;
    this.detail = options.detail;
  }
}

export function buildModelsUrlCandidates(input) {
  const baseURL = normalizeUrl(input?.baseURL ?? input?.baseUrl ?? "");
  const modelsUrl = normalizeUrl(input?.modelsUrl ?? input?.modelsURL ?? "");
  const isFullUrl = Boolean(input?.isFullUrl);

  if (modelsUrl) return [modelsUrl];
  if (!baseURL) return [];

  const candidates = [];
  const add = (value) => {
    const normalized = normalizeUrl(value);
    if (normalized && !candidates.includes(normalized)) candidates.push(normalized);
  };

  if (isFullUrl) {
    const derived = deriveRootFromFullUrl(baseURL);
    add(`${derived}/v1/models`);
  } else if (/\/v\d+$/i.test(baseURL)) {
    add(`${baseURL}/models`);
    if (!/\/v1$/i.test(baseURL)) add(`${baseURL}/v1/models`);
  } else {
    add(`${baseURL}/v1/models`);
    add(`${baseURL}/models`);
  }

  const lowered = baseURL.toLowerCase();
  for (const suffix of COMPAT_SUFFIXES) {
    if (lowered.endsWith(suffix)) {
      const root = baseURL.slice(0, baseURL.length - suffix.length);
      add(`${root}/v1/models`);
      add(`${root}/models`);
    }
  }

  return candidates;
}

export async function testProviderConnection(config, options = {}) {
  const startedAtMs = Date.now();
  try {
    const result = await fetchProviderModels(config, options);
    return {
      ok: true,
      status: "connected",
      message: `Connected. /models returned ${result.models.length} model(s).`,
      latencyMs: Date.now() - startedAtMs,
      modelCount: result.models.length,
      endpoint: result.endpoint,
    };
  } catch (error) {
    const normalized = normalizeProviderError(error);
    return {
      ok: false,
      status: "failed",
      message: normalized.message,
      latencyMs: Date.now() - startedAtMs,
      modelCount: 0,
      endpoint: normalized.endpoint,
      errorCategory: normalized.category,
      httpStatus: normalized.status,
      detail: normalized.detail,
    };
  }
}

export async function fetchProviderModels(config, options = {}) {
  const apiKey = String(config?.apiKey ?? "").trim();
  if (!apiKey) {
    throw new ProviderIntelligenceError("API key is required.", { category: "missing_api_key" });
  }

  const candidates = buildModelsUrlCandidates(config);
  if (candidates.length === 0) {
    throw new ProviderIntelligenceError("Base URL or Models URL is required.", { category: "missing_base_url" });
  }

  let lastEndpointError;
  const timeoutMs = Number(config?.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  for (const endpoint of candidates) {
    try {
      const startedAtMs = Date.now();
      const json = await fetchJson(endpoint, {
        apiKey,
        timeoutMs,
        userAgent: config?.customUserAgent ?? options.userAgent,
      });
      const models = parseOpenAIModelsResponse(json);
      return {
        ok: true,
        endpoint,
        latencyMs: Date.now() - startedAtMs,
        models,
      };
    } catch (error) {
      const normalized = normalizeProviderError(error);
      if (normalized.category === "endpoint_not_found") {
        lastEndpointError = normalized;
        continue;
      }
      throw normalized;
    }
  }

  throw lastEndpointError ?? new ProviderIntelligenceError("No working /models endpoint was found.", { category: "endpoint_not_found" });
}

export async function loadModelMetadataCatalog(options = {}) {
  const cachePath = options.cachePath;
  const now = Date.now();
  if (cachePath) {
    const cached = await readJsonFile(cachePath);
    if (cached?.fetchedAtMs && now - cached.fetchedAtMs < MODELS_DEV_CACHE_MAX_AGE_MS && cached.data) {
      return normalizeModelCatalog(cached.data);
    }
  }

  try {
    const data = await fetchJson(MODELS_DEV_URL, { timeoutMs: options.timeoutMs ?? 10000 });
    if (cachePath) {
      await fs.mkdir(dirname(cachePath), { recursive: true });
      await fs.writeFile(cachePath, JSON.stringify({ fetchedAtMs: now, data }, null, 2), "utf8");
    }
    return normalizeModelCatalog(data);
  } catch (error) {
    if (cachePath) {
      const cached = await readJsonFile(cachePath);
      if (cached?.data) return normalizeModelCatalog(cached.data, { stale: true });
    }
    return normalizeModelCatalog({}, { stale: true, error: normalizeProviderError(error).message });
  }
}

export function enrichProviderModels({ providerId, models, catalog, existingMetadata = {} }) {
  const metadata = {};
  for (const model of models) {
    const id = typeof model === "string" ? model : model?.id;
    if (!id) continue;
    const ownedBy = typeof model === "object" ? model.ownedBy ?? model.owned_by : undefined;
    const catalogEntry = findCatalogEntry(catalog, providerId, id);
    const inferred = metadataFromCatalogEntry(id, catalogEntry, ownedBy);
    metadata[id] = mergeModelMetadata(inferred, existingMetadata[id]);
  }
  return metadata;
}

export function mergeProviderModelMetadata(autoMetadata = {}, existingMetadata = {}) {
  const merged = { ...autoMetadata };
  for (const [modelId, existing] of Object.entries(existingMetadata ?? {})) {
    merged[modelId] = mergeModelMetadata(autoMetadata[modelId] ?? { modelId }, existing);
  }
  return merged;
}

function mergeModelMetadata(autoValue = {}, existingValue = {}) {
  const existing = isRecord(existingValue) ? existingValue : {};
  const auto = isRecord(autoValue) ? autoValue : {};
  const userEdited = existing.source === "manual" || existing.manual === true;
  if (userEdited) return { ...auto, ...existing };

  return {
    ...auto,
    ...Object.fromEntries(Object.entries(existing).filter(([, value]) => value !== undefined && value !== null && value !== "")),
  };
}

function metadataFromCatalogEntry(modelId, entry, ownedBy) {
  const model = entry?.model ?? {};
  const limit = isRecord(model.limit) ? model.limit : {};
  const api = isRecord(model.api) ? model.api : {};
  const capabilitiesSource = isRecord(model.capabilities) ? model.capabilities : api;
  const price = normalizePricing(model.cost ?? model.pricing ?? api.cost ?? api.pricing);
  const capabilities = normalizeCapabilities(capabilitiesSource, model);
  const contextWindow = numberOrUndefined(limit.context ?? model.context ?? model.context_length ?? model.contextWindow);
  const outputWindow = numberOrUndefined(limit.output ?? model.output ?? model.max_output_tokens);
  const displayName = stringOrUndefined(model.name ?? model.displayName ?? modelId);
  const hasMetadata = Boolean(contextWindow || outputWindow || price || capabilities.length > 0);

  return {
    modelId,
    displayName,
    contextWindow,
    outputWindow,
    price,
    capabilities,
    metadataStatus: hasMetadata ? (contextWindow && (price || capabilities.length > 0) ? "complete" : "partial") : "unknown",
    status: stringOrUndefined(model.status),
    ownedBy: stringOrUndefined(ownedBy ?? model.owned_by ?? model.ownedBy),
    source: entry ? "models.dev" : "provider",
    updatedAtMs: Date.now(),
  };
}

function normalizePricing(value) {
  const cost = Array.isArray(value) ? value[0] : value;
  if (!isRecord(cost)) return undefined;
  const input = numberOrUndefined(cost.input ?? cost.prompt ?? cost.prompt_token ?? cost.input_token);
  const cachedInput = numberOrUndefined(cost.cache_read ?? cost.cached_input ?? cost.input_cache_read ?? cost.cacheInput);
  const output = numberOrUndefined(cost.output ?? cost.completion ?? cost.completion_token ?? cost.output_token);
  if (input === undefined && cachedInput === undefined && output === undefined) return undefined;
  return { input, cachedInput, output };
}

function normalizeCapabilities(capabilities, model) {
  const result = [];
  const add = (label) => {
    if (!result.includes(label)) result.push(label);
  };
  const source = isRecord(capabilities) ? capabilities : {};
  if (truthy(source.tool_call ?? source.tools ?? source.function_calling)) add("Tools");
  if (truthy(source.reasoning ?? source.thinking)) add("Reasoning");
  if (truthy(source.structured_outputs ?? source.json_schema ?? source.json_mode)) add("JSON mode");
  if (truthy(source.input_image ?? source.vision ?? source.image)) add("Vision");
  if (truthy(source.input_pdf ?? source.pdf)) add("PDF");
  const modalities = Array.isArray(model?.modalities) ? model.modalities : Array.isArray(source.modalities) ? source.modalities : [];
  if (modalities.some((item) => String(item).toLowerCase().includes("image"))) add("Vision");
  if (result.length === 0 && Object.keys(source).length > 0) add("Metadata");
  return result;
}

function normalizeModelCatalog(raw, meta = {}) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const provider of raw) collectProviderEntries(entries, provider?.id, provider, provider?.models);
  } else if (isRecord(raw)) {
    for (const [providerId, provider] of Object.entries(raw)) {
      collectProviderEntries(entries, providerId, provider, isRecord(provider) ? provider.models : undefined);
    }
  }
  return { entries, stale: Boolean(meta.stale), error: meta.error };
}

function collectProviderEntries(entries, providerId, provider, models) {
  if (!models) return;
  const providerName = stringOrUndefined(provider?.name ?? providerId);
  if (Array.isArray(models)) {
    for (const model of models) {
      const modelId = stringOrUndefined(model?.id ?? model?.api ?? model?.name);
      if (modelId) entries.push({ providerId: String(providerId), providerName, modelId, model });
    }
    return;
  }
  if (isRecord(models)) {
    for (const [modelId, model] of Object.entries(models)) {
      entries.push({ providerId: String(providerId), providerName, modelId, model: isRecord(model) ? { id: modelId, ...model } : { id: modelId } });
    }
  }
}

function findCatalogEntry(catalog, providerId, modelId) {
  const lowerProvider = String(providerId ?? "").toLowerCase();
  const lowerModel = String(modelId ?? "").toLowerCase();
  const entries = Array.isArray(catalog?.entries) ? catalog.entries : [];
  return (
    entries.find((entry) => entry.providerId?.toLowerCase() === lowerProvider && entry.modelId?.toLowerCase() === lowerModel) ??
    entries.find((entry) => entry.modelId?.toLowerCase() === lowerModel)
  );
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const headers = { Accept: "application/json" };
    if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
    if (options.userAgent) headers["User-Agent"] = String(options.userAgent);
    const response = await fetch(url, { method: "GET", headers, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      throw new ProviderIntelligenceError(`HTTP ${response.status} from ${url}.`, {
        category: response.status === 401 || response.status === 403 ? "auth_failed" : response.status === 404 || response.status === 405 ? "endpoint_not_found" : "provider_error",
        status: response.status,
        endpoint: url,
        detail: text.slice(0, ERROR_BODY_MAX_CHARS),
      });
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new ProviderIntelligenceError("Provider returned invalid JSON.", { category: "invalid_response", endpoint: url, detail: text.slice(0, ERROR_BODY_MAX_CHARS) });
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new ProviderIntelligenceError("Provider request timed out.", { category: "timeout", endpoint: url });
    }
    if (error instanceof ProviderIntelligenceError) throw error;
    throw new ProviderIntelligenceError(error?.message ?? "Network request failed.", { category: "network_error", endpoint: url });
  } finally {
    clearTimeout(timer);
  }
}

function parseOpenAIModelsResponse(json) {
  const data = Array.isArray(json?.data) ? json.data : undefined;
  if (!data) {
    throw new ProviderIntelligenceError("/models response did not contain a data array.", { category: "invalid_response" });
  }
  return data
    .map((item) => ({ id: stringOrUndefined(item?.id), ownedBy: stringOrUndefined(item?.owned_by ?? item?.ownedBy) }))
    .filter((item) => item.id)
    .sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeProviderError(error) {
  if (error instanceof ProviderIntelligenceError) return error;
  return new ProviderIntelligenceError(error?.message ?? String(error), { category: "provider_error" });
}

function normalizeUrl(value) {
  return String(value ?? "").trim().replace(/\/+$/, "");
}

function deriveRootFromFullUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return url.replace(/\/[^/]*$/, "");
  }
}

async function readJsonFile(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

function dirname(filePath) {
  return filePath.replace(/[\\/][^\\/]*$/, "");
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOrUndefined(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function numberOrUndefined(value) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
}

function truthy(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}
