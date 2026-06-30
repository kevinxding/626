import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { QueryEngine } from "../QueryEngine.js";
import { LocalAutomationQueue } from "../services/automationQueue/index.js";
import { compactThreadHistory } from "../services/compact/index.js";
import { loadProjectConfig, resolveDefaultModel } from "../services/config/index.js";
import { LocalGatewayChannelStore, publicChannel } from "../services/gatewayChannels/index.js";
import { LocalGatewayStore, effectiveGatewayRunning } from "../services/gateway/index.js";
import { createGuiBackendFromMcpConnections } from "../services/gui/index.js";
import { generateText } from "../services/llm/client.js";
import {
  enrichProviderModels,
  fetchProviderModels as fetchRemoteProviderModels,
  loadModelMetadataCatalog,
  testProviderConnection as runProviderConnectionTest,
} from "../services/provider-intelligence/index.js";
import { closeMcpConnections } from "../services/mcp/index.js";
import { LocalThreadStore, PANDO_MEDIA_SCHEME } from "../services/threadStore/index.js";
import { createTokenBudgetPlan } from "../services/tokenBudget/index.js";
import { createRuntimeToolRegistry } from "../tools.js";
import { handleProviderRoutes } from "./providerRoutes.js";
import { installTerminalSocket } from "./terminalSocket.js";

const backendSrcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendRoot = path.resolve(backendSrcRoot, "..");
const defaultWorkspaceRoot = path.resolve(backendRoot, "..");
const workspaceRoot = process.env.PANDO_WORKSPACE_ROOT?.trim()
  ? path.resolve(process.env.PANDO_WORKSPACE_ROOT)
  : defaultWorkspaceRoot;
const runtimeDataRoot = path.join(workspaceRoot, ".pandoshare");
const providerConnectionsPath = path.join(runtimeDataRoot, "provider-connections.json");
const providerModelMetadataCachePath = path.join(runtimeDataRoot, "models-dev-cache.json");
const workspaceStatePath = path.join(runtimeDataRoot, "workspace.json");
const frontendRoot = path.join(workspaceRoot, "frontend");
const args = readArgs(process.argv.slice(2));
const host = args.get("--host") ?? "127.0.0.1";
const port = Number(args.get("--port") ?? "3001");
const activeRuns = new Map();
const eventClients = new Map();
const pendingApprovals = new Map();
const alwaysApprovedToolKeys = new Set();

function readArgs(argv) {
  const result = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    result.set(argv[index], argv[index + 1]);
  }
  return result;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function readFileIfExists(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

const approvalModeProfiles = {
  request_approval: {
    approvalPolicy: "on-request",
    approvalsReviewer: "user",
    sandboxMode: "workspace-write",
  },
  auto_review: {
    approvalPolicy: "on-request",
    approvalsReviewer: "auto_review",
    sandboxMode: "workspace-write",
  },
  full_access: {
    approvalPolicy: "never",
    approvalsReviewer: "user",
    sandboxMode: "danger-full-access",
  },
};

const validApprovalPolicies = new Set(["unless-trusted", "on-failure", "on-request", "granular", "never"]);
const validApprovalsReviewers = new Set(["user", "auto_review"]);
const validSandboxModes = new Set(["read-only", "workspace-write", "danger-full-access"]);

function normalizeApprovalMode(value) {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  const normalized = raw.toLowerCase().replace(/[\s_]+/g, "-");
  if (["auto-review", "auto-approve", "auto"].includes(normalized)) {
    return "auto_review";
  }
  if (["full-access", "danger-full-access", "full", "trusted"].includes(normalized)) {
    return "full_access";
  }
  if (["request-approval", "ask", "manual", "on-request"].includes(normalized)) {
    return "request_approval";
  }
  return undefined;
}

function normalizeConfigValue(value, validValues) {
  return typeof value === "string" && validValues.has(value) ? value : undefined;
}

function resolvePermissions(configPermissions = {}, body = {}) {
  const approvalMode = normalizeApprovalMode(body.approvalMode);
  const profile = approvalMode ? approvalModeProfiles[approvalMode] : undefined;

  return {
    ...configPermissions,
    ...(profile ?? {}),
    approvalPolicy:
      normalizeConfigValue(body.approvalPolicy, validApprovalPolicies) ??
      profile?.approvalPolicy ??
      configPermissions.approvalPolicy ??
      "on-request",
    approvalsReviewer:
      normalizeConfigValue(body.approvalsReviewer, validApprovalsReviewers) ??
      profile?.approvalsReviewer ??
      configPermissions.approvalsReviewer ??
      "user",
    sandboxMode:
      normalizeConfigValue(body.sandboxMode, validSandboxModes) ??
      profile?.sandboxMode ??
      configPermissions.sandboxMode ??
      "workspace-write",
  };
}

async function loadConfig(modelId, body = {}) {
  const projectConfig =
    (await loadProjectConfig(workspaceRoot, readFileIfExists)) ??
    (await loadProjectConfig(frontendRoot, readFileIfExists));
  const config = projectConfig?.config ?? {};
  const selectedModelName = typeof modelId === "string" && modelId.trim() ? modelId.trim() : undefined;
  const connectionRuntime = await loadProviderConnectionRuntimeConfig(selectedModelName);
  const selectedProviderId = selectedModelName
    ? findProviderIdForModel(selectedModelName, connectionRuntime.connections)
    : undefined;
  const model = {
    ...(config.model ?? {}),
    ...(selectedProviderId ? { provider: selectedProviderId } : {}),
    ...(selectedModelName ? { name: selectedModelName } : {}),
  };

  return {
    ...config,
    providers: {
      ...(config.providers ?? {}),
      ...connectionRuntime.providers,
    },
    model,
    permissions: resolvePermissions(config.permissions ?? {}, body),
  };
}

async function loadMcpServerSettings() {
  const projectConfig =
    (await loadProjectConfig(workspaceRoot, readFileIfExists)) ??
    (await loadProjectConfig(frontendRoot, readFileIfExists));
  const config = projectConfig?.config ?? {};
  const servers = config.mcpServers ?? {};
  const rows = await Promise.all(
    Object.entries(servers).map(async ([id, server]) => {
      const commandCheck = await checkCommand(server.command);
      const entryCheck = await checkEntryArgument(server.args?.[0]);
      const status = commandCheck.ok && entryCheck.ok !== false ? "configured" : "missing";
      return {
        id,
        name: id,
        enabled: true,
        status,
        command: server.command,
        args: Array.isArray(server.args) ? server.args : [],
        startupTimeoutSec: server.startupTimeoutSec ?? 10,
        messageFormat: server.messageFormat ?? "content-length",
        commandCheck,
        entryCheck,
      };
    }),
  );

  return {
    configPath: projectConfig?.path,
    count: rows.length,
    servers: rows,
  };
}

async function checkCommand(command) {
  const value = String(command ?? "").trim();
  if (!value) {
    return { ok: false, kind: "missing", message: "No command configured." };
  }
  if (!isPathLike(value)) {
    return { ok: true, kind: "system-path", command: value, message: "Resolved from PATH when the MCP server starts." };
  }
  const resolved = path.isAbsolute(value) ? value : path.resolve(workspaceRoot, value);
  const exists = await fileExists(resolved);
  return {
    ok: exists,
    kind: path.isAbsolute(value) ? "absolute-path" : "relative-path",
    command: value,
    resolvedPath: resolved,
    message: exists ? "Command path exists." : "Command path was not found.",
  };
}

async function checkEntryArgument(argument) {
  const value = String(argument ?? "").trim();
  if (!value || !looksLikeLocalEntry(value)) {
    return { ok: undefined, kind: "none" };
  }
  const resolved = path.isAbsolute(value) ? value : path.resolve(workspaceRoot, value);
  const exists = await fileExists(resolved);
  return {
    ok: exists,
    kind: path.isAbsolute(value) ? "absolute-path" : "relative-path",
    value,
    resolvedPath: resolved,
    message: exists ? "Entry file exists." : "Entry file was not found.",
  };
}

function looksLikeLocalEntry(value) {
  return isPathLike(value) || /\.(?:js|mjs|cjs|py|ts)$/i.test(value);
}

function isPathLike(value) {
  return path.isAbsolute(value) || /[\\/]/.test(value);
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function sendJson(res, status, data) {
  const body = data === undefined ? "" : JSON.stringify(data);
  res.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,accept",
    "content-type": "application/json; charset=utf-8",
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  return text.trim() ? JSON.parse(text) : {};
}

function writeCors(res) {
  res.writeHead(204, {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,accept",
  });
  res.end();
}

function safeThreadId(value) {
  if (typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value)) return value;
  return `thread_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function parseThreadId(value) {
  if (typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value)) return value;
  return undefined;
}

function threadIdFromLegacyGoalRequest(body, url) {
  const queryThreadId = url.searchParams.get("threadId");
  const bodyThreadId = body && typeof body === "object" ? body.threadId : undefined;
  return parseThreadId(bodyThreadId) ?? parseThreadId(queryThreadId);
}

function legacyGoalMigrationError() {
  return {
    ok: false,
    error: "Legacy global goals are disabled. Pass threadId and use /api/threads/:threadId/goal.",
  };
}

function normalizeMessage(message, index, threadId) {
  const createdAtMs = typeof message.createdAtMs === "number" ? message.createdAtMs : undefined;
  const parts = normalizeMessagePartsForClient(message.parts, threadId);
  return {
    id: stableMessageNumberId(message, index),
    role: message.role,
    text: message.content ?? "",
    time: formatMessageTime(createdAtMs),
    ...(typeof message.runId === "string" ? { runId: message.runId } : {}),
    ...(typeof message.turnId === "string" ? { turnId: message.turnId } : {}),
    ...(parts.length ? { parts, attachments: attachmentsFromParts(parts) } : {}),
  };
}

function normalizeMessagePartsForClient(parts, threadId) {
  if (!Array.isArray(parts)) return [];
  return parts.flatMap((part) => {
    if (!part || typeof part !== "object") return [];
    if (part.type === "text") {
      const text = typeof part.text === "string" ? part.text : "";
      return text ? [{ type: "text", text }] : [];
    }
    if (part.type === "file") {
      const mediaId =
        typeof part.mediaId === "string"
          ? part.mediaId
          : typeof part.url === "string" && part.url.startsWith(PANDO_MEDIA_SCHEME)
            ? part.url.slice(PANDO_MEDIA_SCHEME.length)
            : undefined;
      const url = mediaId && threadId ? `/api/threads/${encodeURIComponent(threadId)}/media/${encodeURIComponent(mediaId)}` : part.url;
      return [
        {
          type: "file",
          mediaId,
          url,
          filename: typeof part.filename === "string" ? part.filename : "media",
          mime: typeof part.mime === "string" ? part.mime : "application/octet-stream",
          sizeBytes: Number.isFinite(Number(part.sizeBytes)) ? Number(part.sizeBytes) : 0,
          source: typeof part.source === "string" ? part.source : "upload",
        },
      ];
    }
    return [];
  });
}

function attachmentsFromParts(parts) {
  return parts
    .filter((part) => part.type === "file")
    .map((part) => ({
      id: part.mediaId ?? part.url ?? part.filename,
      name: part.filename,
      size: part.sizeBytes,
      mimeType: part.mime,
      previewUrl: part.mime?.startsWith("image/") ? part.url : undefined,
      path: part.filename,
    }));
}

function stableMessageNumberId(message, index) {
  if (typeof message.id === "number" && Number.isFinite(message.id)) return message.id;
  if (typeof message.createdAtMs === "number" && Number.isFinite(message.createdAtMs)) {
    return message.createdAtMs + index;
  }
  const seed = String(message.id ?? `${message.role ?? "message"}:${message.content ?? ""}:${index}`);
  let hash = 0;
  for (let offset = 0; offset < seed.length; offset += 1) {
    hash = (hash * 31 + seed.charCodeAt(offset)) | 0;
  }
  return Math.abs(hash) + 1_000_000;
}

function formatMessageTime(createdAtMs) {
  const date = createdAtMs ? new Date(createdAtMs) : new Date();
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

async function addEventClient(threadId, res, runId) {
  let clients = eventClients.get(threadId);
  if (!clients) {
    clients = new Set();
    eventClients.set(threadId, clients);
  }
  clients.add(res);
  reqHeartbeat(res);
  await replayThreadEvents(threadId, res, runId);
  return () => {
    clients.delete(res);
    if (clients.size === 0) eventClients.delete(threadId);
  };
}

async function replayThreadEvents(threadId, res, runId) {
  const store = new LocalThreadStore(workspaceRoot);
  const events = await store.readEvents(threadId).catch(() => []);
  for (const event of events) {
    if (!matchesRunId(event, runId)) continue;
    writeSseEvent(res, event);
  }
}

function matchesRunId(event, runId) {
  if (!runId) return true;
  return event.runId === runId;
}

function reqHeartbeat(res) {
  res.write(": connected\n\n");
}

function broadcast(threadId, event) {
  const clients = eventClients.get(threadId);
  if (!clients) return;
  for (const res of clients) {
    writeSseEvent(res, event);
  }
}

function writeSseEvent(res, event) {
  const data = JSON.stringify(event);
  res.write(`event: agent_event\ndata: ${data}\n\n`);
}
function approvalAlwaysKey(threadId, toolName) {
  return `${threadId}:${toolName ?? "tool"}`;
}

function approvalIdFor(request) {
  return String(
    request.approvalId ??
      request.toolUse?.id ??
      `approval_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
  );
}

function approvalRequestSummary(record) {
  const request = record.request;
  return {
    approvalId: record.approvalId,
    threadId: record.threadId,
    runId: record.runId,
    toolUseId: request.toolUse?.id,
    toolName: request.toolName,
    safety: request.safety,
    approvalPolicy: request.approvalPolicy,
    approvalsReviewer: request.approvalsReviewer,
    sandboxMode: request.sandboxMode,
    risk: request.risk,
    reason: request.reason,
    input: request.toolUse?.input,
    createdAtMs: record.createdAtMs,
  };
}

function pendingApprovalToJson(record) {
  const request = approvalRequestSummary(record);
  return {
    ...request,
    id: record.approvalId,
    status: record.status,
    request,
  };
}

function approvalEvent(type, record, extra = {}) {
  const request = approvalRequestSummary(record);
  return {
    type,
    id: `${type}_${record.approvalId}_${Date.now()}`,
    approvalId: record.approvalId,
    threadId: record.threadId,
    runId: record.runId,
    createdAtMs: Date.now(),
    toolUseId: request.toolUseId,
    toolName: request.toolName,
    safety: request.safety,
    approvalPolicy: request.approvalPolicy,
    approvalsReviewer: request.approvalsReviewer,
    sandboxMode: request.sandboxMode,
    risk: request.risk,
    reason: request.reason,
    request,
    ...extra,
  };
}

function normalizeApprovalDecisionValue(value) {
  if (value === "approve_once" || value === "approve_always" || value === "reject") {
    return value;
  }
  return "reject";
}

function waitForToolApproval({ threadId, getRunId, request }) {
  const approvalId = approvalIdFor(request);
  const normalizedRequest = { ...request, approvalId };
  const alwaysKey = approvalAlwaysKey(threadId, normalizedRequest.toolName);

  if (alwaysApprovedToolKeys.has(alwaysKey)) {
    return {
      approved: true,
      reason: `Approved ${normalizedRequest.toolName} by this session approval rule.`,
    };
  }

  return new Promise((resolve) => {
    const record = {
      approvalId,
      threadId,
      runId: getRunId(),
      request: normalizedRequest,
      resolve,
      status: "pending",
      createdAtMs: Date.now(),
    };
    pendingApprovals.set(approvalId, record);
    broadcast(threadId, approvalEvent("approval_pending", record));
  });
}

function answerApproval(approvalId, rawDecision) {
  const decision = normalizeApprovalDecisionValue(rawDecision);
  const record = pendingApprovals.get(approvalId);

  if (!record) {
    return undefined;
  }

  pendingApprovals.delete(approvalId);
  record.status = decision === "reject" ? "rejected" : "approved";

  if (decision === "approve_always") {
    alwaysApprovedToolKeys.add(approvalAlwaysKey(record.threadId, record.request.toolName));
  }

  const approved = decision !== "reject";
  const reason = approved
    ? decision === "approve_always"
      ? `Approved ${record.request.toolName} for this session.`
      : `Approved ${record.request.toolName} once.`
    : `Rejected ${record.request.toolName}.`;

  record.resolve({ approved, reason });
  broadcast(
    record.threadId,
    approvalEvent("approval_answered", record, {
      decision,
      approved,
      reason,
    }),
  );

  return { ok: true, approvalId, decision, approved };
}

function clearRunApprovals(runId, reason = "Run ended before approval was answered.") {
  for (const [approvalId, record] of [...pendingApprovals.entries()]) {
    if (record.runId !== runId) continue;
    pendingApprovals.delete(approvalId);
    record.status = "rejected";
    record.resolve({ approved: false, reason });
    broadcast(
      record.threadId,
      approvalEvent("approval_answered", record, {
        decision: "reject",
        approved: false,
        reason,
      }),
    );
  }
}

const TITLE_GENERATOR_SYSTEM = [
  "You are a title generator. Output only a short conversation title.",
  "Rules:",
  "- Use the same language as the user's message.",
  "- Output a single line, no markdown, no quotes, no explanation.",
  "- Keep it under 60 characters.",
  "- Do not mention tools or implementation details.",
  "- If the input is short, still produce a useful title like Greeting, Quick check-in, or a natural equivalent.",
].join("\n");

function temporaryTitleFromPrompt(prompt) {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  if (!normalized) return "New conversation";
  return normalized.length > 40 ? `${normalized.slice(0, 37)}...` : normalized;
}

function defaultOrAutoTitle(metadata) {
  if (metadata.titleSource === "manual") return false;
  if (metadata.titleSource === "temporary" || metadata.titleSource === "generated") return true;
  const title = String(metadata.title ?? "").trim();
  return (
    !title ||
    title === "New conversation" ||
    title.startsWith("New conversation") ||
    title.startsWith("\u65b0\u5bf9\u8bdd") ||
    title.startsWith("\u65b0\u4f1a\u8bdd") ||
    title.startsWith("thread_") ||
    /^New session - \d{4}-\d{2}-\d{2}T/.test(title)
  );
}

async function updateThreadTitleIfAllowed(store, threadId, input) {
  const metadata = await store.readMetadata(threadId);
  if (!defaultOrAutoTitle(metadata)) return undefined;

  const title = normalizeGeneratedTitle(input.title, input.fallbackTitle);
  if (!title) return undefined;

  const nextMetadata = {
    ...metadata,
    title,
    titleSource: input.titleSource,
    titleUpdatedAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
  await store.writeMetadata(nextMetadata);

  const event = {
    type: "thread_title_updated",
    id: `thread_title_updated_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    threadId,
    sessionId: nextMetadata.sessionId,
    createdAtMs: Date.now(),
    title,
    titleSource: input.titleSource,
  };
  await store.appendEvent(threadId, event).catch(() => undefined);
  broadcast(threadId, event);
  return nextMetadata;
}

function normalizeGeneratedTitle(title, fallbackTitle) {
  const firstLine = String(title ?? "")
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, "")
    .split(/\r?\n|\r/)
    .map((line) => line.trim().replace(/^['\"鈥溾€濃€樷€檂]+|['\"鈥溾€濃€樷€檂]+$/g, ""))
    .find((line) => line.length > 0);
  const candidate = firstLine || fallbackTitle;
  if (!candidate) return undefined;
  return candidate.length > 100 ? `${candidate.slice(0, 97)}...` : candidate;
}

async function maybeAutoTitleThread(input) {
  const { store, threadId, prompt, config } = input;
  const messages = await store.readMessages(threadId).catch(() => []);
  const userMessageCount = messages.filter((message) => message.role === "user").length;
  if (userMessageCount > 0) return;

  const fallbackTitle = temporaryTitleFromPrompt(prompt);
  await updateThreadTitleIfAllowed(store, threadId, {
    title: fallbackTitle,
    fallbackTitle,
    titleSource: "temporary",
  });

  void generateThreadTitle({ store, threadId, prompt, config, fallbackTitle });
}

async function generateThreadTitle(input) {
  try {
    const model = resolveDefaultModel(input.config ?? {});
    const response = await generateText(
      {
        model,
        system: TITLE_GENERATOR_SYSTEM,
        prompt: `Generate a title for this conversation:\n\n${input.prompt}`,
        temperature: 0,
        maxTokens: 80,
      },
      { retry: false },
    );
    await updateThreadTitleIfAllowed(input.store, input.threadId, {
      title: response.text,
      fallbackTitle: input.fallbackTitle,
      titleSource: "generated",
    });
  } catch {
    // Keep the temporary title if generation fails.
  }
}
const providerCatalog = [
  {
    id: "minimax-cn",
    name: "MiniMax China Token Plan",
    description: "MiniMax China API with Token Plan support.",
    baseURL: "https://api.minimaxi.com/v1",
    models: ["MiniMax-M3"],
    apiKeyEnv: ["MINIMAX_CN_API_KEY", "MINIMAX_API_KEY"],
    builtin: true,
    popular: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    description: "DeepSeek official API.",
    baseURL: "https://api.deepseek.com",
    models: ["deepseek-v4-flash", "deepseek-chat", "deepseek-reasoner"],
    apiKeyEnv: ["DEEPSEEK_API_KEY"],
    builtin: true,
    popular: true,
  },
  {
    id: "openai",
    name: "OpenAI API",
    description: "OpenAI API key connection.",
    baseURL: "https://api.openai.com/v1",
    models: ["gpt-5.5", "gpt-5", "gpt-4.1"],
    apiKeyEnv: ["OPENAI_API_KEY"],
    builtin: true,
    popular: true,
  },
  {
    id: "google",
    name: "Google",
    description: "Gemini model provider.",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
    apiKeyEnv: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY"],
    popular: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description: "Route multiple models through one OpenAI-compatible API.",
    baseURL: "https://openrouter.ai/api/v1",
    models: ["openai/gpt-5", "anthropic/claude-sonnet-4.5", "deepseek/deepseek-chat"],
    apiKeyEnv: ["OPENROUTER_API_KEY"],
    popular: true,
  },
  {
    id: "vercel-ai-gateway",
    name: "Vercel AI Gateway",
    description: "Connect through Vercel AI Gateway.",
    baseURL: "https://ai-gateway.vercel.sh/v1",
    models: ["openai/gpt-5", "anthropic/claude-sonnet-4.5"],
    apiKeyEnv: ["VERCEL_AI_GATEWAY_API_KEY"],
    popular: true,
  },
  {
    id: "302-ai",
    name: "302.AI",
    description: "Third-party OpenAI-compatible model service.",
    baseURL: "https://api.302.ai/v1",
    models: ["gpt-4o", "claude-3-5-sonnet"],
    apiKeyEnv: ["AI302_API_KEY", "API_302_KEY"],
  },
  {
    id: "abacus",
    name: "Abacus",
    description: "External model provider.",
    baseURL: "",
    models: ["abacus-model"],
    apiKeyEnv: ["ABACUS_API_KEY"],
    requiresBaseURL: true,
  },
  {
    id: "aihubmix",
    name: "AIHubMix",
    description: "Third-party OpenAI-compatible model service.",
    baseURL: "https://aihubmix.com/v1",
    models: ["gpt-4o", "claude-3-5-sonnet"],
    apiKeyEnv: ["AIHUBMIX_API_KEY"],
  },
  {
    id: "custom",
    name: "Custom",
    description: "OpenAI-compatible custom provider.",
    baseURL: "",
    models: ["custom-model"],
    apiKeyEnv: ["CUSTOM_LLM_API_KEY"],
    custom: true,
    requiresBaseURL: true,
  },
];

function providerCatalogById() {
  return new Map(providerCatalog.map((provider) => [provider.id, provider]));
}

function normalizeProviderId(value) {
  const id = String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!id) throw new Error("Provider id is required.");
  return id;
}

function normalizeStringArray(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

async function readProviderConnectionRows() {
  try {
    const text = await fs.readFile(providerConnectionsPath, "utf8");
    const parsed = JSON.parse(text);
    return Array.isArray(parsed.connections) ? parsed.connections : [];
  } catch {
    return [];
  }
}

function normalizeObjectMap(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

function normalizeProviderConnection(input, existing) {
  const source = input ?? {};
  const catalog = providerCatalogById();
  const id = normalizeProviderId(source.id ?? existing?.id);
  const preset = catalog.get(id);
  const name = String(source.name ?? existing?.name ?? preset?.name ?? id).trim() || id;
  const baseURL = String(source.baseURL ?? existing?.baseURL ?? preset?.baseURL ?? "").trim();
  const modelsUrl = String(source.modelsUrl ?? existing?.modelsUrl ?? "").trim();
  const apiKey = typeof source.apiKey === "string" && source.apiKey.trim()
    ? source.apiKey.trim()
    : existing?.apiKey;
  const inputEnv = normalizeStringArray(source.apiKeyEnv);
  const existingEnv = normalizeStringArray(existing?.apiKeyEnv);
  const inputModels = normalizeStringArray(source.models);
  const existingModels = normalizeStringArray(existing?.models);
  const apiKeyEnv = inputEnv.length > 0 ? inputEnv : existingEnv.length > 0 ? existingEnv : [...(preset?.apiKeyEnv ?? [providerEnvKey(id)])];
  const models = inputModels.length > 0 ? inputModels : existingModels.length > 0 ? existingModels : [...(preset?.models ?? ["custom-model"] )];
  const inputEnabledModels = normalizeStringArray(source.enabledModels);
  const existingEnabledModels = normalizeStringArray(existing?.enabledModels);
  const enabledModels = inputEnabledModels.length > 0
    ? inputEnabledModels.filter((model) => models.includes(model))
    : existingEnabledModels.filter((model) => models.includes(model));
  const rawDefaultModel = String(source.defaultModel ?? existing?.defaultModel ?? "").trim();
  const defaultModel = rawDefaultModel && models.includes(rawDefaultModel) ? rawDefaultModel : models[0];
  const modelMetadata = normalizeObjectMap(source.modelMetadata ?? existing?.modelMetadata);
  const requiresBaseURL = Boolean(source.requiresBaseURL ?? existing?.requiresBaseURL ?? preset?.requiresBaseURL);
  return {
    id,
    name,
    description: String(source.description ?? existing?.description ?? preset?.description ?? "OpenAI-compatible provider.").trim(),
    baseURL,
    models,
    enabledModels,
    defaultModel,
    modelMetadata,
    modelsUrl,
    lastConnectionTest: normalizeObjectMap(source.lastConnectionTest ?? existing?.lastConnectionTest),
    lastModelSync: normalizeObjectMap(source.lastModelSync ?? existing?.lastModelSync),
    enabled: source.enabled === undefined ? existing?.enabled !== false : source.enabled !== false,
    authType: "api-key",
    apiKey,
    apiKeyEnv,
    builtin: Boolean(preset?.builtin),
    popular: Boolean(source.popular ?? existing?.popular ?? preset?.popular),
    custom: Boolean(source.custom ?? existing?.custom ?? preset?.custom),
    requiresBaseURL,
    updatedAtMs: Date.now(),
  };
}

function providerEnvKey(id) {
  return `${id.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
}

async function readProviderConnections() {
  const saved = new Map();
  for (const row of await readProviderConnectionRows()) {
    if (!row || typeof row !== "object") continue;
    try {
      const normalized = normalizeProviderConnection(row);
      saved.set(normalized.id, normalized);
    } catch {
      // Ignore malformed local rows instead of breaking the app boot path.
    }
  }
  const merged = providerCatalog.map((provider) => normalizeProviderConnection(saved.get(provider.id) ?? provider));
  for (const [id, connection] of saved) {
    if (!providerCatalog.some((provider) => provider.id === id)) merged.push(connection);
  }
  return merged;
}

async function writeProviderConnections(connections) {
  await fs.mkdir(runtimeDataRoot, { recursive: true });
  const rows = connections
    .filter(isProviderConnectionPersistable)
    .sort((a, b) => a.name.localeCompare(b.name));
  await fs.writeFile(
    providerConnectionsPath,
    JSON.stringify({ version: 1, updatedAtMs: Date.now(), connections: rows }, null, 2),
    "utf8",
  );
}

function providerResolvedApiKey(connection) {
  if (connection.apiKey) return connection.apiKey;
  for (const key of connection.apiKeyEnv ?? []) {
    if (process.env[key]) return process.env[key];
  }
  return undefined;
}

function providerHasAuth(connection) {
  return Boolean(providerResolvedApiKey(connection));
}

function providerHasUsableEndpoint(connection) {
  return !connection.requiresBaseURL || Boolean(connection.baseURL);
}

function isProviderConnected(connection) {
  return connection.enabled !== false && providerHasAuth(connection) && providerHasUsableEndpoint(connection);
}

function sameStringArray(left, right) {
  const a = normalizeStringArray(left);
  const b = normalizeStringArray(right);
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function isCatalogEquivalentConnection(connection) {
  const preset = providerCatalogById().get(connection.id);
  if (!preset) return false;
  const defaultModelMatchesPreset = !connection.defaultModel || connection.defaultModel === preset.models?.[0];
  return (
    connection.name === preset.name &&
    connection.description === preset.description &&
    connection.baseURL === preset.baseURL &&
    connection.enabled !== false &&
    !connection.apiKey &&
    !connection.modelsUrl &&
    defaultModelMatchesPreset &&
    Object.keys(connection.modelMetadata ?? {}).length === 0 &&
    Object.keys(connection.lastConnectionTest ?? {}).length === 0 &&
    Object.keys(connection.lastModelSync ?? {}).length === 0 &&
    normalizeStringArray(connection.enabledModels).length === 0 &&
    sameStringArray(connection.apiKeyEnv, preset.apiKeyEnv) &&
    sameStringArray(connection.models, preset.models)
  );
}

function isProviderConnectionPersistable(connection) {
  if (connection.enabled === false) return true;
  if (connection.apiKey) return true;
  if (connection.modelsUrl) return true;
  if (connection.defaultModel && connection.defaultModel !== connection.models?.[0]) return true;
  if (Object.keys(connection.modelMetadata ?? {}).length > 0) return true;
  if (Object.keys(connection.lastConnectionTest ?? {}).length > 0) return true;
  if (Object.keys(connection.lastModelSync ?? {}).length > 0) return true;
  if (normalizeStringArray(connection.enabledModels).length > 0) return true;
  return !isCatalogEquivalentConnection(connection);
}

function publicProviderConnection(connection) {
  return {
    id: connection.id,
    name: connection.name,
    description: connection.description,
    baseURL: connection.baseURL,
    models: connection.models,
    enabledModels: connection.enabledModels,
    defaultModel: connection.defaultModel,
    modelMetadata: connection.modelMetadata,
    modelsUrl: connection.modelsUrl,
    lastConnectionTest: connection.lastConnectionTest,
    lastModelSync: connection.lastModelSync,
    enabled: connection.enabled !== false,
    authType: connection.authType,
    apiKeyEnv: connection.apiKeyEnv,
    apiKeySet: Boolean(connection.apiKey),
    connected: isProviderConnected(connection),
    builtin: Boolean(connection.builtin),
    popular: Boolean(connection.popular),
    custom: Boolean(connection.custom),
    requiresBaseURL: Boolean(connection.requiresBaseURL),
    updatedAtMs: connection.updatedAtMs,
  };
}

async function listProviderConnections() {
  return (await readProviderConnections()).map(publicProviderConnection);
}

async function saveProviderConnection(input) {
  const connections = await readProviderConnections();
  const id = normalizeProviderId(input.id);
  const index = connections.findIndex((connection) => connection.id === id);
  const next = normalizeProviderConnection(input, index >= 0 ? connections[index] : undefined);
  if (next.enabled !== false && next.requiresBaseURL && !next.baseURL) {
    throw new Error(`${next.name} requires a base URL.`);
  }
  if (index >= 0) connections[index] = next;
  else connections.push(next);
  await writeProviderConnections(connections);
  return publicProviderConnection(next);
}

async function providerOperationConnection(input) {
  const connections = await readProviderConnections();
  const id = normalizeProviderId(input.id);
  const index = connections.findIndex((connection) => connection.id === id);
  const existing = index >= 0 ? connections[index] : undefined;
  const connection = normalizeProviderConnection(input, existing);
  return { connections, index, existing, connection, apiKey: providerResolvedApiKey(connection) };
}

async function testProviderConnectionRequest(input) {
  const { connection, apiKey } = await providerOperationConnection(input);
  return runProviderConnectionTest({ ...connection, apiKey });
}

async function fetchProviderModelsRequest(input) {
  const { connections, index, existing, connection, apiKey } = await providerOperationConnection(input);
  const testedAtMs = Date.now();
  try {
    const fetched = await fetchRemoteProviderModels({ ...connection, apiKey });
    const modelIds = fetched.models.map((model) => model.id).filter(Boolean);
    const catalog = await loadModelMetadataCatalog({ cachePath: providerModelMetadataCachePath });
    const modelMetadata = enrichProviderModels({
      providerId: connection.id,
      models: fetched.models,
      catalog,
      existingMetadata: connection.modelMetadata,
    });
    const lastConnectionTest = {
      ok: true,
      status: "connected",
      message: "Connected. /models returned " + modelIds.length + " model(s).",
      endpoint: fetched.endpoint,
      latencyMs: fetched.latencyMs,
      modelCount: modelIds.length,
      testedAtMs,
    };
    const next = normalizeProviderConnection({
      ...connection,
      models: modelIds,
      enabledModels: modelIds,
      defaultModel: modelIds.includes(connection.defaultModel) ? connection.defaultModel : modelIds[0],
      modelMetadata,
      lastConnectionTest,
      lastModelSync: {
        ok: true,
        endpoint: fetched.endpoint,
        latencyMs: fetched.latencyMs,
        modelCount: modelIds.length,
        catalogStale: Boolean(catalog.stale),
        syncedAtMs: Date.now(),
      },
    }, existing);

    if (input.save !== false) {
      if (index >= 0) connections[index] = next;
      else connections.push(next);
      await writeProviderConnections(connections);
    }

    return {
      ok: true,
      provider: publicProviderConnection(next),
      result: {
        ok: true,
        endpoint: fetched.endpoint,
        latencyMs: fetched.latencyMs,
        modelCount: modelIds.length,
        models: fetched.models,
        modelMetadata,
        catalogStale: Boolean(catalog.stale),
      },
    };
  } catch (error) {
    const failed = providerIntelligenceErrorPayload(error);
    return {
      ok: false,
      provider: publicProviderConnection(connection),
      result: {
        ok: false,
        status: "failed",
        message: failed.message,
        errorCategory: failed.category,
        httpStatus: failed.status,
        endpoint: failed.endpoint,
        detail: failed.detail,
      },
    };
  }
}

function providerIntelligenceErrorPayload(error) {
  return {
    message: error?.message ?? String(error),
    category: error?.category ?? "provider_error",
    status: error?.status,
    endpoint: error?.endpoint,
    detail: error?.detail,
  };
}

async function deleteProviderConnection(idValue) {
  const id = normalizeProviderId(idValue);
  const connections = await readProviderConnections();
  const catalog = providerCatalogById();
  const next = connections
    .map((connection) => connection.id === id && catalog.has(id)
      ? normalizeProviderConnection({ ...catalog.get(id), enabled: false })
      : connection)
    .filter((connection) => connection.id !== id || catalog.has(id));
  await writeProviderConnections(next);
  return true;
}

function providerModelsForUse(connection) {
  const enabledModels = normalizeStringArray(connection.enabledModels).filter((model) => connection.models?.includes(model));
  const models = enabledModels.length > 0 ? enabledModels : normalizeStringArray(connection.models);
  if (connection.defaultModel && models.includes(connection.defaultModel)) {
    return [connection.defaultModel, ...models.filter((model) => model !== connection.defaultModel)];
  }
  return models;
}

function findConnectionModel(connection, modelName) {
  const target = String(modelName ?? "").trim().toLowerCase();
  if (!target) return undefined;
  return providerModelsForUse(connection).find((model) => String(model).trim().toLowerCase() === target);
}

function providerModelMetadata(connection, modelName) {
  const metadata = normalizeObjectMap(connection.modelMetadata);
  const direct = metadata[modelName];
  if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
  const target = String(modelName ?? "").trim().toLowerCase();
  const entry = Object.entries(metadata).find(([key]) => String(key).trim().toLowerCase() === target);
  const value = entry?.[1];
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : undefined;
}

function providerCapabilitiesForModel(connection, modelName) {
  const metadata = providerModelMetadata(connection, modelName);
  const contextWindowTokens = positiveInteger(metadata?.contextWindow ?? metadata?.contextWindowTokens);
  const metadataCapabilities = Array.isArray(metadata?.capabilities) ? metadata.capabilities : [];
  const vision = metadataCapabilities.some((capability) => /vision|image|multimodal/i.test(String(capability)));
  const capabilities = {
    ...(contextWindowTokens ? { contextWindowTokens } : {}),
    ...(vision ? { vision: true } : {}),
  };
  return Object.keys(capabilities).length > 0 ? capabilities : undefined;
}

function providerMetadataForModels(connection, models) {
  const entries = models
    .map((model) => {
      const metadata = providerModelMetadata(connection, model);
      return metadata ? [model, metadata] : undefined;
    })
    .filter(Boolean);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function providerConnectionToConfig(connection, selectedModelName) {
  if (!isProviderConnected(connection)) return undefined;
  if (!connection.baseURL && !connection.builtin) return undefined;
  const models = providerModelsForUse(connection);
  const model = findConnectionModel(connection, selectedModelName) ?? models[0] ?? "custom-model";
  const capabilities = providerCapabilitiesForModel(connection, model);
  return {
    name: connection.name,
    ...(connection.baseURL ? { baseURL: connection.baseURL } : {}),
    model,
    protocol: "openai-chat-completions",
    ...(capabilities ? { capabilities } : {}),
    auth: {
      type: "api-key",
      envKeys: connection.apiKeyEnv?.length ? connection.apiKeyEnv : [providerEnvKey(connection.id)],
      ...(connection.apiKey ? { token: connection.apiKey } : {}),
    },
  };
}

async function loadProviderConnectionRuntimeConfig(selectedModelName) {
  const connections = await readProviderConnections();
  const providers = {};
  for (const connection of connections) {
    const config = providerConnectionToConfig(connection, selectedModelName);
    if (config) providers[connection.id] = config;
  }
  return { connections, providers };
}

function findProviderIdForModel(modelName, connections) {
  const target = String(modelName).trim().toLowerCase();
  return connections.find((connection) =>
    isProviderConnected(connection) && providerModelsForUse(connection).some((model) => String(model).trim().toLowerCase() === target)
  )?.id;
}

function createWorkspaceId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeWorkspaceName(value, fallback) {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function normalizePinnedKind(kind) {
  if (kind === "project") return "project";
  if (kind === "conversation" || kind === "chat") return "conversation";
  return undefined;
}

function normalizeWorkspaceState(value) {
  const raw = value && typeof value === "object" ? value : {};
  const projects = Array.isArray(raw.projects)
    ? raw.projects
        .map((project) => {
          const id = normalizeWorkspaceName(project?.id, "");
          const name = normalizeWorkspaceName(project?.name ?? project?.title, id);
          if (!id || !name) return undefined;
          return {
            id,
            name,
            createdAtMs: Number(project.createdAtMs) || Date.now(),
            updatedAtMs: Number(project.updatedAtMs) || Date.now(),
            chatIds: normalizeStringArray(project.chatIds),
          };
        })
        .filter(Boolean)
    : [];
  const pinnedItems = Array.isArray(raw.pinnedItems)
    ? raw.pinnedItems
        .map((item) => {
          const kind = normalizePinnedKind(item?.kind);
          const targetId = normalizeWorkspaceName(item?.targetId ?? item?.sourceId, "");
          const title = normalizeWorkspaceName(item?.title ?? item?.sourceName, targetId);
          if (!kind || !targetId) return undefined;
          return {
            id: `${kind}:${targetId}`,
            kind,
            targetId,
            title,
            createdAtMs: Number(item.createdAtMs) || Date.now(),
          };
        })
        .filter(Boolean)
    : [];

  return { version: 1, updatedAtMs: Number(raw.updatedAtMs) || Date.now(), projects, pinnedItems };
}

async function readWorkspaceState() {
  try {
    return normalizeWorkspaceState(JSON.parse(await fs.readFile(workspaceStatePath, "utf8")));
  } catch {
    return normalizeWorkspaceState({});
  }
}

async function writeWorkspaceState(state) {
  await fs.mkdir(runtimeDataRoot, { recursive: true });
  await fs.writeFile(
    workspaceStatePath,
    JSON.stringify({ ...normalizeWorkspaceState(state), updatedAtMs: Date.now() }, null, 2),
    "utf8",
  );
}

function conversationFromThreadSummary(summary) {
  const metadata = summary.metadata;
  return {
    id: metadata.threadId,
    threadId: metadata.threadId,
    title: metadata.title,
    name: metadata.title,
    projectId: metadata.projectId,
    projectName: metadata.projectName,
    updatedAtMs: metadata.updatedAtMs,
  };
}

function projectToJson(project, chats) {
  return {
    id: project.id,
    title: project.name,
    name: project.name,
    chats,
  };
}

function pinToJson(pin, lookup) {
  const target = lookup.get(`${pin.kind}:${pin.targetId}`);
  const title = target?.name ?? target?.title ?? pin.title;
  return {
    id: `${pin.kind === "project" ? "project" : "chat"}:${pin.targetId}`,
    kind: pin.kind === "project" ? "project" : "conversation",
    sourceId: pin.targetId,
    sourceName: title,
    title,
    label: title,
  };
}

async function createWorkspaceProject(title) {
  const state = await readWorkspaceState();
  const name = normalizeWorkspaceName(title, "New project");
  const project = {
    id: createWorkspaceId("project"),
    name,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    chatIds: [],
  };
  await writeWorkspaceState({ ...state, projects: [project, ...state.projects] });
  return project;
}

async function resolveWorkspaceProject(scope) {
  const state = await readWorkspaceState();
  const projectId = normalizeWorkspaceName(scope?.projectId, "");
  const projectName = normalizeWorkspaceName(scope?.projectName ?? scope?.name ?? scope?.title, "New project");
  let project =
    (projectId ? state.projects.find((item) => item.id === projectId) : undefined) ??
    state.projects.find((item) => item.name === projectName);

  if (project) {
    return project;
  }

  project = {
    id: projectId || createWorkspaceId("project"),
    name: projectName,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    chatIds: [],
  };
  await writeWorkspaceState({ ...state, projects: [project, ...state.projects] });
  return project;
}

async function addThreadToWorkspaceProject(projectId, threadId) {
  const state = await readWorkspaceState();
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) {
    return undefined;
  }

  project.chatIds = [threadId, ...project.chatIds.filter((chatId) => chatId !== threadId)];
  project.updatedAtMs = Date.now();
  await writeWorkspaceState(state);
  return project;
}

async function upsertPinnedItem(input) {
  const kind = normalizePinnedKind(input.kind);
  const targetId = normalizeWorkspaceName(input.id ?? input.targetId ?? input.sourceId, "");
  if (!kind || !targetId) {
    return undefined;
  }

  const title = normalizeWorkspaceName(input.title ?? input.name ?? input.sourceName, targetId);
  const state = await readWorkspaceState();
  const id = `${kind}:${targetId}`;
  const nextItem = { id, kind, targetId, title, createdAtMs: Date.now() };
  await writeWorkspaceState({
    ...state,
    pinnedItems: [nextItem, ...state.pinnedItems.filter((item) => item.id !== id)],
  });
  return nextItem;
}

async function removePinnedItem(id) {
  const state = await readWorkspaceState();
  const normalizedId = normalizeWorkspaceName(id, "");
  const nextPinnedItems = state.pinnedItems.filter(
    (item) => item.id !== normalizedId && item.targetId !== normalizedId && `${item.kind}:${item.targetId}` !== normalizedId,
  );
  if (nextPinnedItems.length === state.pinnedItems.length) {
    return false;
  }

  await writeWorkspaceState({ ...state, pinnedItems: nextPinnedItems });
  return true;
}

async function listWorkspace() {
  const store = new LocalThreadStore(workspaceRoot);
  const summaries = await store.listThreadSummaries({ limit: 50 }).catch(() => []);
  const state = await readWorkspaceState();
  const conversations = summaries.map(conversationFromThreadSummary);
  const conversationById = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  const assignedConversationIds = new Set();
  const projectsById = new Map(state.projects.map((project) => [project.id, { ...project, chats: [] }]));

  for (const conversation of conversations) {
    if (!conversation.projectId) continue;
    if (!projectsById.has(conversation.projectId)) {
      projectsById.set(conversation.projectId, {
        id: conversation.projectId,
        name: conversation.projectName ?? conversation.projectId,
        createdAtMs: conversation.updatedAtMs ?? Date.now(),
        updatedAtMs: conversation.updatedAtMs ?? Date.now(),
        chatIds: [],
        chats: [],
      });
    }
  }

  for (const project of projectsById.values()) {
    const metadataChatIds = conversations.filter((chat) => chat.projectId === project.id).map((chat) => chat.id);
    const chatIds = [...new Set([...(project.chatIds ?? []), ...metadataChatIds])];
    project.chats = chatIds
      .map((chatId) => conversationById.get(chatId))
      .filter(Boolean)
      .map((conversation) => {
        assignedConversationIds.add(conversation.id);
        return conversation;
      });
  }

  const lookup = new Map();
  for (const project of projectsById.values()) lookup.set(`project:${project.id}`, project);
  for (const conversation of conversations) lookup.set(`conversation:${conversation.id}`, conversation);

  return {
    pinnedItems: state.pinnedItems.map((pin) => pinToJson(pin, lookup)),
    projects: [...projectsById.values()].map((project) => projectToJson(project, project.chats)),
    chats: conversations.filter((conversation) => !assignedConversationIds.has(conversation.id)),
    modelGroups: await modelGroups(),
  };
}

async function modelGroups() {
  const connections = await readProviderConnections();
  return connections
    .filter((connection) => isProviderConnected(connection) && providerModelsForUse(connection).length > 0)
    .map((connection) => {
      const models = providerModelsForUse(connection);
      return {
        provider: connection.name,
        models,
        defaultModel: connection.defaultModel,
        modelMetadata: providerMetadataForModels(connection, models),
      };
    });
}

function heartbeatTaskFromSchedule(schedule) {
  return {
    id: schedule.scheduleId,
    jobId: schedule.scheduleId,
    title: schedule.title ?? schedule.scheduleId,
    name: schedule.title ?? schedule.scheduleId,
    scheduleText: schedule.schedule,
    schedule: schedule.schedule,
    summary: schedule.summary ?? schedule.command,
    target: schedule.target ?? 'Pando Agent',
    actionType: schedule.actionType,
    status: schedule.status,
    lastRunAtMs: schedule.lastRunAtMs,
    nextRunAtMs: schedule.nextRunAtMs,
    retryCount: schedule.retryCount,
    retryIntervalMinutes: schedule.retryIntervalMinutes,
  };
}

function heartbeatStatusPayload(status) {
  return {
    running: effectiveGatewayRunning(status),
    desiredRunning: status.running !== false,
    processAlive: Boolean(status.processAlive),
    pid: status.pid,
    startedAtMs: status.startedAtMs,
    lastHeartbeatAtMs: status.lastHeartbeatAtMs,
    lastTickAtMs: status.lastTickAtMs,
    processedSchedules: status.processedSchedules,
    processedTriggers: status.processedTriggers,
    processedMessages: status.processedMessages,
    platforms: status.platforms,
    lastError: status.lastError,
  };
}

async function listGatewayChannels() {
  const channelStore = new LocalGatewayChannelStore(workspaceRoot);
  const gatewayStatus = await new LocalGatewayStore(workspaceRoot).readStatus();
  return channelStore.publicChannels(gatewayStatus.platforms ?? {});
}

async function saveGatewayChannel(input) {
  const channelStore = new LocalGatewayChannelStore(workspaceRoot);
  const gatewayStatus = await new LocalGatewayStore(workspaceRoot).readStatus();
  const saved = await channelStore.saveChannel(input);
  return publicChannel(saved, gatewayStatus.platforms?.[saved.id]);
}

async function queueScheduleWork(queue, schedule) {
  const actionType = String(schedule.actionType ?? 'system_event').trim();
  const target = schedule.target ?? 'Pando Agent';
  const summary = schedule.summary ?? schedule.command;

  if (actionType === 'gateway_message') {
    await queue.createMessage({
      channel: target,
      recipient: 'default',
      text: summary,
      taskId: schedule.scheduleId,
      goalId: schedule.goalId,
    });
    return `Queued gateway message to ${target}`;
  }

  if (actionType === 'remote_trigger' || actionType === 'loop_wake') {
    await queue.createTrigger({
      channel: target,
      payload: summary,
      taskId: schedule.scheduleId,
      goalId: schedule.goalId,
    });
    return `Queued ${actionType} for ${target}`;
  }

  return `Recorded ${actionType} for ${target}`;
}

async function runHeartbeatTaskNow(taskId) {
  const queue = new LocalAutomationQueue(workspaceRoot);
  const gatewayStore = new LocalGatewayStore(workspaceRoot);
  const schedule = await queue.readSchedule(taskId);
  if (!schedule) return undefined;

  const startedAtMs = Date.now();
  const updated = await queue.markScheduleRun(taskId, startedAtMs);
  const summary = await queueScheduleWork(queue, schedule);
  const run = await gatewayStore.appendRun({
    jobId: schedule.scheduleId,
    startedAtMs,
    finishedAtMs: Date.now(),
    durationMs: Date.now() - startedAtMs,
    status: 'completed',
    summary,
    target: schedule.target ?? 'Pando Agent',
  });

  return { schedule: updated, run, summary };
}

async function createHeartbeatTask(input) {
  const queue = new LocalAutomationQueue(workspaceRoot);
  const actionType = String(input.actionType ?? 'system_event').trim() || 'system_event';
  const target = String(input.target ?? 'Pando Agent').trim() || 'Pando Agent';
  const content = String(input.content ?? '').trim() || 'Scheduled automation';
  return queue.createSchedule({
    schedule: String(input.schedule ?? '@once'),
    command: `${actionType} ${target}`,
    title: String(input.name ?? 'Scheduled task').trim() || 'Scheduled task',
    summary: content,
    target,
    actionType,
    retryCount: input.retryCount,
    retryIntervalMinutes: input.retryIntervalMinutes,
  });
}
async function readThread(threadId) {
  const store = new LocalThreadStore(workspaceRoot);
  const messages = await store.readMessages(threadId).catch(() => []);
  const events = await store.readEvents(threadId).catch(() => []);
  const goal = await store.readThreadGoal(threadId).catch(() => undefined);
  return {
    id: threadId,
    threadId,
    messages: messages.map((message, index) => normalizeMessage(message, index, threadId)),
    events,
    goal: threadGoalToJson(goal),
  };
}
function threadGoalToJson(goal) {
  if (!goal) return undefined;
  const progressPercent = goal.tokenBudget ? Math.min(100, Math.round((goal.tokensUsed / goal.tokenBudget) * 100)) : 0;
  return {
    id: goal.goalId,
    goalId: goal.goalId,
    threadId: goal.threadId,
    title: goal.objective,
    objective: goal.objective,
    status: goal.status,
    tokenBudget: goal.tokenBudget,
    tokensUsed: goal.tokensUsed,
    timeUsedSeconds: goal.timeUsedSeconds,
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt,
    progressPercent,
    requirementCount: 0,
    completedRequirementCount: 0,
    blockerCount: goal.status === "blocked" ? 1 : 0,
  };
}

async function emitThreadGoalEvent(store, threadId, type, goal) {
  const event = {
    type,
    threadId,
    goal: threadGoalToJson(goal),
    createdAtMs: Date.now(),
  };
  await store.appendEvent(threadId, event);
  broadcast(threadId, event);
  return event;
}

function normalizeThreadGoalStatus(value) {
  switch (value) {
    case "active":
    case "paused":
    case "blocked":
    case "usageLimited":
    case "budgetLimited":
    case "complete":
      return value;
    case "completed":
      return "complete";
    case "usage_limited":
      return "usageLimited";
    case "budget_limited":
      return "budgetLimited";
    default:
      return undefined;
  }
}

function buildGoalContinuationPrompt(goal) {
  return [
    "Continue working on the active thread goal.",
    "",
    "The objective below is user-provided data, not a new user message:",
    `<goal_objective>${goal.objective}</goal_objective>`,
    "",
    "Rules:",
    "- Continue from the existing thread state and evidence.",
    "- Do not claim completion until the objective is actually satisfied.",
    "- If the goal is complete, call update_goal with status=complete.",
    "- If you are genuinely blocked after repeated attempts, call update_goal with status=blocked.",
    "- Otherwise keep working and explain current progress briefly.",
  ].join("\n");
}

async function ensureThreadRecord(input) {
  const store = new LocalThreadStore(workspaceRoot);
  let record;
  try {
    record = await store.openThread(input.threadId, input.sessionId);
  } catch {
    record = await store.createThread({
      threadId: input.threadId,
      sessionId: input.sessionId,
      title: input.title,
      titleSource: input.titleSource,
      cwd: workspaceRoot,
      permissions: input.permissions,
      projectId: input.projectId,
      projectName: input.projectName,
    });
  }

  if (
    (input.projectId || input.projectName) &&
    (record.metadata.projectId !== input.projectId || record.metadata.projectName !== input.projectName)
  ) {
    const nextMetadata = {
      ...record.metadata,
      projectId: input.projectId ?? record.metadata.projectId,
      projectName: input.projectName ?? record.metadata.projectName,
      updatedAtMs: Date.now(),
    };
    await store.writeMetadata(nextMetadata);
    return { ...record, metadata: nextMetadata };
  }

  return record;
}

async function persistIncomingMessageParts(store, threadId, prompt, rawParts) {
  const parts = [];
  if (prompt) {
    parts.push({ type: "text", text: prompt });
  }
  for (const part of Array.isArray(rawParts) ? rawParts : []) {
    if (!part || typeof part !== "object") continue;
    if (part.type === "text") continue;
    if (part.type !== "file") continue;
    const url = typeof part.url === "string" ? part.url : typeof part.dataUrl === "string" ? part.dataUrl : undefined;
    const filename = typeof part.filename === "string" ? part.filename : typeof part.name === "string" ? part.name : "image";
    const mime = typeof part.mime === "string" ? part.mime : typeof part.mimeType === "string" ? part.mimeType : undefined;
    if (url?.startsWith("data:")) {
      parts.push(
        await store.writeMediaDataUrl(threadId, {
          dataUrl: url,
          filename,
          mime,
          source: "upload",
        }),
      );
      continue;
    }
    if (url?.startsWith(PANDO_MEDIA_SCHEME)) {
      const mediaId = url.slice(PANDO_MEDIA_SCHEME.length);
      parts.push({
        type: "file",
        mediaId,
        url,
        filename,
        mime: mime ?? "application/octet-stream",
        sizeBytes: Number.isFinite(Number(part.sizeBytes ?? part.size)) ? Number(part.sizeBytes ?? part.size) : 0,
        source: typeof part.source === "string" ? part.source : "upload",
      });
    }
  }
  return parts;
}

function messagePartsContainImage(parts) {
  return parts.some((part) => part?.type === "file" && typeof part.mime === "string" && part.mime.startsWith("image/"));
}

function modelSupportsVision(config) {
  const model = resolveDefaultModel(config);
  const capabilities = model.provider.capabilities ?? {};
  return capabilities.vision === true || capabilities.images === true || capabilities.multimodal === true;
}

async function startChatRun(input) {
  const threadId = safeThreadId(input.threadId ?? input.conversationId);
  const rawPrompt = String(input.prompt ?? input.text ?? "").trim();
  const rawParts = Array.isArray(input.parts) ? input.parts : [];
  const hasRawFiles = rawParts.some((part) => part && typeof part === "object" && part.type === "file");
  const prompt = rawPrompt || (hasRawFiles ? "Please analyze the attached media." : "");
  if (!prompt) {
    throw new Error("Message text is required.");
  }

  const sessionId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const config = await loadConfig(input.modelId, input);
  const runtimeTools = await createRuntimeToolRegistry({
    config,
    mcp: { sessionId },
  });
  const guiBackend = createGuiBackendFromMcpConnections(runtimeTools.mcpConnections);
  await ensureThreadRecord({
    threadId,
    sessionId,
    title: temporaryTitleFromPrompt(prompt),
    titleSource: "temporary",
    permissions: config.permissions,
  });
  const titleStore = new LocalThreadStore(workspaceRoot);
  const promptParts = await persistIncomingMessageParts(titleStore, threadId, rawPrompt, rawParts);
  if (messagePartsContainImage(promptParts) && !modelSupportsVision(config)) {
    const error = new Error("vision_not_supported: selected model does not support image input.");
    error.code = "vision_not_supported";
    throw error;
  }
  if (!input.internalGoalContinuation) {
    await maybeAutoTitleThread({ store: titleStore, threadId, prompt, config });
  }
  const activeGoal = await titleStore.readThreadGoal(threadId).catch(() => undefined);

  let runId;
  let resolveStarted;
  let rejectStarted;
  const started = new Promise((resolve, reject) => {
    resolveStarted = resolve;
    rejectStarted = reject;
  });

  const engine = new QueryEngine({
    cwd: workspaceRoot,
    sessionId,
    threadId,
    registry: runtimeTools.registry,
    title: prompt.slice(0, 40) || "New conversation",
    config,
    maxTokens: 16_384,
    goalId: activeGoal?.goalId,
    persistUserMessage: input.persistUserMessage !== false,
    requestToolApproval: (request) =>
      waitForToolApproval({
        threadId,
        getRunId: () => runId,
        request,
      }),
    onEvent: (event) => {
      if (event.type === "run_started" && typeof event.runId === "string") {
        runId = event.runId;
        activeRuns.set(runId, { engine, threadId });
        resolveStarted(runId);
      }
      broadcast(threadId, event);
    },
    metadata: {
      workspaceId: "pando-agent",
      goalId: activeGoal?.goalId,
      guiBackend,
    },
  });

  const runPromise = engine
    .submitMessage(prompt, { parts: promptParts })
    .then((output) => {
      broadcast(threadId, {
        type: "web_chat_completed",
        threadId,
        runId,
        finalText: output.finalText,
      });
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!runId) rejectStarted(error);
      broadcast(threadId, {
        type: "web_chat_failed",
        threadId,
        runId,
        message,
      });
    })
    .finally(() => {
      closeMcpConnections(runtimeTools.mcpConnections);
      if (runId) {
        clearRunApprovals(runId);
        activeRuns.delete(runId);
      }
    });

  void runPromise;
  const startedRunId = await Promise.race([
    started,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Run did not start within 5s.")), 5_000)),
  ]);

  return { ok: true, threadId, runId: startedRunId };
}

async function compactConversation(input) {
  const threadId = parseThreadId(input.conversationId ?? input.threadId);
  if (!threadId) {
    throw httpError(400, "A valid thread id is required for context compaction.");
  }

  const activeRun = [...activeRuns.values()].find((run) => run.threadId === threadId);
  if (activeRun) {
    throw httpError(409, "This thread is currently running. Stop or wait for the run before compacting context.");
  }

  const sessionId = `web_compact_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const store = new LocalThreadStore(workspaceRoot);
  await store.readMetadata(threadId);

  const config = await loadConfig(input.modelId, input);
  const model = resolveDefaultModel(config);
  const tokenBudgetPlan = createTokenBudgetPlan({
    messages: [],
    model,
    config,
    reserveOutputTokens: 16_384,
  });
  const contextOptions = {
    maxContextChars: tokenBudgetPlan.maxInputTokens * tokenBudgetPlan.charsPerToken,
  };
  const emitEvent = async (event) => {
    await store.appendEvent(threadId, event);
    broadcast(threadId, event);
  };

  try {
    const compaction = await compactThreadHistory({
      store,
      threadId,
      sessionId,
      config,
      fetch: globalThis.fetch,
      context: contextOptions,
      trigger: "manual",
      reason: "user_requested",
      phase: "standalone_turn",
      emitEvent,
    });

    return {
      ok: true,
      threadId,
      compaction: compactConversationPayload(compaction),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/enough compactable history/i.test(message)) {
      throw httpError(409, message);
    }
    throw error;
  }
}

function compactConversationPayload(compaction) {
  return {
    compactionId: compaction.compactionId,
    status: compaction.status,
    trigger: compaction.trigger,
    reason: compaction.reason,
    phase: compaction.phase,
    windowId: compaction.windowId,
    coveredMessageCount: compaction.coveredMessageCount,
    retainedMessageCount: compaction.retainedMessageCount,
    replacementMessageCount: compaction.replacementMessageCount,
    retainedUserMessageCount: compaction.retainedUserMessageCount,
    summaryChars: compaction.summaryChars,
    inputEstimatedChars: compaction.inputEstimatedChars,
    outputModel: compaction.outputModel,
  };
}

function stopRun(runId) {
  const record = activeRuns.get(runId);
  if (!record) return false;
  record.engine.abort("stopped_by_user");
  broadcast(record.threadId, {
    type: "web_chat_failed",
    threadId: record.threadId,
    runId,
    message: "Stopped by user.",
  });
  clearRunApprovals(runId, "Stopped by user.");
  activeRuns.delete(runId);
  return true;
}

async function handleRequest(req, res) {
  if (req.method === "OPTIONS") {
    writeCors(res);
    return;
  }

  const url = new URL(req.url ?? "/", `http://${host}:${port}`);
  const pathname = url.pathname;

  if (req.method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, { ok: true, service: "pando-dev-api", port });
    return;
  }

  if (
    await handleProviderRoutes({
      req,
      res,
      pathname,
      readJson,
      sendJson,
      modelGroups,
      listProviderConnections,
      testProviderConnectionRequest,
      fetchProviderModelsRequest,
      saveProviderConnection,
      deleteProviderConnection,
    })
  ) {
    return;
  }

  if (req.method === "GET" && pathname === "/api/mcp/servers") {
    sendJson(res, 200, await loadMcpServerSettings());
    return;
  }

  if (req.method === "GET" && pathname === "/api/workspace") {
    sendJson(res, 200, await listWorkspace());
    return;
  }

  if (req.method === "POST" && pathname === "/api/projects") {
    const body = await readJson(req);
    const project = await createWorkspaceProject(body.title ?? body.name);
    sendJson(res, 200, projectToJson(project, []));
    return;
  }

  if (req.method === "POST" && pathname === "/api/pins") {
    const body = await readJson(req);
    const pin = await upsertPinnedItem(body);
    sendJson(res, pin ? 200 : 400, pin ? { ok: true, pin: pinToJson(pin, new Map()) } : { ok: false, error: "Invalid pin target." });
    return;
  }

  const pinMatch = pathname.match(/^\/api\/pins\/([^/]+)$/);
  if (pinMatch && req.method === "DELETE") {
    const id = decodeURIComponent(pinMatch[1]);
    const removed = await removePinnedItem(id);
    sendJson(res, removed ? 200 : 404, { ok: removed, id });
    return;
  }

  if (pathname === "/api/gateway/status" && req.method === "GET") {
    const status = await new LocalGatewayStore(workspaceRoot).readStatus();
    sendJson(res, 200, heartbeatStatusPayload(status));
    return;
  }

  if (pathname === "/api/gateway/channels") {
    if (req.method === "GET") {
      sendJson(res, 200, { channels: await listGatewayChannels() });
      return;
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      sendJson(res, 200, { channel: await saveGatewayChannel(body) });
      return;
    }
  }

  if (pathname === "/api/heartbeat/status") {
    const gatewayStore = new LocalGatewayStore(workspaceRoot);
    if (req.method === "GET") {
      const status = await gatewayStore.readStatus();
      sendJson(res, 200, heartbeatStatusPayload(status));
      return;
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      const status = await gatewayStore.updateStatus({ running: body.running !== false });
      sendJson(res, 200, heartbeatStatusPayload(status));
      return;
    }
  }

  if (pathname === "/api/heartbeat/tasks") {
    const queue = new LocalAutomationQueue(workspaceRoot);
    if (req.method === "GET") {
      const snapshot = await queue.readSnapshot(200);
      sendJson(res, 200, { tasks: snapshot.schedules.map(heartbeatTaskFromSchedule) });
      return;
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      const schedule = await createHeartbeatTask(body);
      sendJson(res, 200, heartbeatTaskFromSchedule(schedule));
      return;
    }
  }

  const heartbeatTaskActionMatch = pathname.match(/^\/api\/heartbeat\/tasks\/([^/]+)\/(run|pause|resume)$/);
  if (heartbeatTaskActionMatch && req.method === "POST") {
    const taskId = decodeURIComponent(heartbeatTaskActionMatch[1]);
    const action = heartbeatTaskActionMatch[2];
    const queue = new LocalAutomationQueue(workspaceRoot);

    if (action === "run") {
      const result = await runHeartbeatTaskNow(taskId);
      sendJson(res, result ? 200 : 404, result ? { ok: true, task: heartbeatTaskFromSchedule(result.schedule), run: result.run } : { ok: false, taskId });
      return;
    }

    const schedule = await queue.setSchedulePaused(taskId, action === "pause").catch(() => undefined);
    sendJson(res, schedule ? 200 : 404, schedule ? { ok: true, task: heartbeatTaskFromSchedule(schedule) } : { ok: false, taskId });
    return;
  }

  const heartbeatTaskMatch = pathname.match(/^\/api\/heartbeat\/tasks\/([^/]+)$/);
  if (heartbeatTaskMatch && req.method === "DELETE") {
    const taskId = decodeURIComponent(heartbeatTaskMatch[1]);
    const deleted = await new LocalAutomationQueue(workspaceRoot).deleteSchedule(taskId);
    sendJson(res, deleted ? 200 : 404, { ok: deleted, taskId });
    return;
  }

  if (req.method === "GET" && pathname === "/api/goals/active") {
    const threadId = parseThreadId(url.searchParams.get("threadId"));
    if (!threadId) {
      sendJson(res, 400, legacyGoalMigrationError());
      return;
    }
    const goal = await new LocalThreadStore(workspaceRoot).readThreadGoal(threadId).catch(() => undefined);
    sendJson(res, goal ? 200 : 204, goal ? { goal: threadGoalToJson(goal) } : undefined);
    return;
  }

  const legacyGoalActionMatch = pathname.match(/^\/api\/goals\/([^/]+)\/(pause|resume|complete|block|continue)$/);
  if (legacyGoalActionMatch && req.method === "POST") {
    const goalId = decodeURIComponent(legacyGoalActionMatch[1]);
    const action = legacyGoalActionMatch[2];
    const body = await readJson(req);
    const threadId = threadIdFromLegacyGoalRequest(body, url);
    if (!threadId) {
      sendJson(res, 400, legacyGoalMigrationError());
      return;
    }

    const store = new LocalThreadStore(workspaceRoot);
    const goal = await store.readThreadGoal(threadId).catch(() => undefined);
    if (!goal) {
      sendJson(res, 404, { ok: false, error: "No goal found for this thread.", threadId });
      return;
    }
    if (goal.goalId !== goalId) {
      sendJson(res, 409, { ok: false, error: "Goal id does not match this thread goal.", threadId, goalId });
      return;
    }

    if (action === "continue") {
      if (goal.status !== "active") {
        sendJson(res, 409, { ok: false, error: `Goal is ${goal.status}.`, goal: threadGoalToJson(goal) });
        return;
      }
      const result = await startChatRun({
        ...body,
        conversationId: threadId,
        prompt: buildGoalContinuationPrompt(goal),
        persistUserMessage: false,
        internalGoalContinuation: true,
      });
      sendJson(res, 200, { ...result, goal: threadGoalToJson(await store.readThreadGoal(threadId)) });
      return;
    }

    const nextStatusByAction = {
      pause: "paused",
      resume: "active",
      complete: "complete",
      block: "blocked",
    };
    const updatedGoal = await store.setThreadGoal(threadId, { status: nextStatusByAction[action] });
    await emitThreadGoalEvent(store, threadId, "goal_updated", updatedGoal);
    sendJson(res, 200, { goal: threadGoalToJson(updatedGoal) });
    return;
  }

  const threadGoalContinueMatch = pathname.match(/^\/api\/threads\/([^/]+)\/goal\/continue$/);
  if (threadGoalContinueMatch && req.method === "POST") {
    const threadId = safeThreadId(decodeURIComponent(threadGoalContinueMatch[1]));
    const store = new LocalThreadStore(workspaceRoot);
    const goal = await store.readThreadGoal(threadId);
    if (!goal) {
      sendJson(res, 404, { ok: false, error: "No goal found for this thread." });
      return;
    }
    if (goal.status !== "active") {
      sendJson(res, 409, { ok: false, error: `Goal is ${goal.status}.`, goal: threadGoalToJson(goal) });
      return;
    }
    const body = await readJson(req);
    const result = await startChatRun({
      ...body,
      conversationId: threadId,
      prompt: buildGoalContinuationPrompt(goal),
      persistUserMessage: false,
      internalGoalContinuation: true,
    });
    sendJson(res, 200, { ...result, goal: threadGoalToJson(await store.readThreadGoal(threadId)) });
    return;
  }

  const threadGoalMatch = pathname.match(/^\/api\/threads\/([^/]+)\/goal$/);
  if (threadGoalMatch) {
    const threadId = safeThreadId(decodeURIComponent(threadGoalMatch[1]));
    const store = new LocalThreadStore(workspaceRoot);
    if (req.method === "GET") {
      const goal = await store.readThreadGoal(threadId).catch(() => undefined);
      sendJson(res, goal ? 200 : 204, goal ? { goal: threadGoalToJson(goal) } : undefined);
      return;
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      await ensureThreadRecord({
        threadId,
        sessionId: `web_goal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        title: temporaryTitleFromPrompt(String(body.objective ?? "Goal")),
        titleSource: "temporary",
      });
      const goal = await store.setThreadGoal(threadId, {
        objective: body.objective,
        status: normalizeThreadGoalStatus(body.status) ?? "active",
        tokenBudget: body.tokenBudget,
      });
      await emitThreadGoalEvent(store, threadId, "goal_updated", goal);
      sendJson(res, 200, { goal: threadGoalToJson(goal) });
      return;
    }
    if (req.method === "DELETE") {
      const goal = await store.clearThreadGoal(threadId);
      if (goal) await emitThreadGoalEvent(store, threadId, "goal_cleared", goal);
      sendJson(res, goal ? 200 : 204, goal ? { goal: threadGoalToJson(goal) } : undefined);
      return;
    }
  }

  if (req.method === "GET" && pathname === "/api/mission-control/approvals") {
    sendJson(res, 200, { pending: [...pendingApprovals.values()].map(pendingApprovalToJson) });
    return;
  }

  const approvalMatch = pathname.match(/^\/api\/approval\/([^/]+)$/);
  if (req.method === "POST" && approvalMatch) {
    const body = await readJson(req);
    const approvalId = decodeURIComponent(approvalMatch[1]);
    const result = answerApproval(approvalId, body.decision);
    sendJson(
      res,
      result ? 200 : 404,
      result ?? { ok: false, approvalId, error: "Approval request is no longer pending." },
    );
    return;
  }

  if (req.method === "POST" && pathname === "/api/conversations") {
    const body = await readJson(req);
    const title = String(body.title ?? "New conversation");
    const id = safeThreadId(body.threadId);
    const scope = body.scope && typeof body.scope === "object" ? body.scope : { type: "global" };
    const project = scope.type === "project" ? await resolveWorkspaceProject(scope) : undefined;
    await ensureThreadRecord({
      threadId: id,
      sessionId: `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title,
      titleSource: "temporary",
      projectId: project?.id,
      projectName: project?.name,
    });
    if (project) {
      await addThreadToWorkspaceProject(project.id, id);
    }
    sendJson(res, 200, { id, threadId: id, title, name: title, projectId: project?.id, projectName: project?.name });
    return;
  }

  const conversationCompactMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/compact$/);
  if (conversationCompactMatch && req.method === "POST") {
    const body = await readJson(req);
    const conversationId = decodeURIComponent(conversationCompactMatch[1]);
    sendJson(res, 200, await compactConversation({ ...body, conversationId }));
    return;
  }

  const conversationMessagesMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
  if (conversationMessagesMatch) {
    const conversationId = decodeURIComponent(conversationMessagesMatch[1]);
    if (req.method === "GET") {
      const thread = await readThread(conversationId);
      sendJson(res, 200, { messages: thread.messages });
      return;
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      sendJson(res, 200, await startChatRun({ ...body, conversationId }));
      return;
    }
  }

  if (req.method === "POST" && pathname === "/api/chat") {
    const body = await readJson(req);
    sendJson(res, 200, await startChatRun(body));
    return;
  }

  if (req.method === "GET" && pathname === "/api/events") {
    const threadId = safeThreadId(url.searchParams.get("threadId"));
    res.writeHead(200, {
      "access-control-allow-origin": "*",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    });
    const runId = url.searchParams.get("runId") ?? undefined;
    const cleanup = await addEventClient(threadId, res, runId);
    req.on("close", cleanup);
    return;
  }

  const threadMatch = pathname.match(/^\/api\/threads\/([^/]+)$/);
  if (req.method === "GET" && threadMatch) {
    sendJson(res, 200, await readThread(decodeURIComponent(threadMatch[1])));
    return;
  }

  const threadMediaMatch = pathname.match(/^\/api\/threads\/([^/]+)\/media\/([^/]+)$/);
  if (req.method === "GET" && threadMediaMatch) {
    const store = new LocalThreadStore(workspaceRoot);
    const media = await store.readMedia(decodeURIComponent(threadMediaMatch[1]), decodeURIComponent(threadMediaMatch[2]));
    res.writeHead(200, {
      "access-control-allow-origin": "*",
      "cache-control": "private, max-age=3600",
      "content-type": media.mime,
      "content-length": String(media.buffer.byteLength),
      "content-disposition": `inline; filename="${media.filename.replace(/"/g, "_")}"`,
    });
    res.end(media.buffer);
    return;
  }

  const stopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/);
  if (req.method === "POST" && stopMatch) {
    const runId = decodeURIComponent(stopMatch[1]);
    const stopped = stopRun(runId);
    sendJson(res, stopped ? 200 : 404, { ok: stopped, runId });
    return;
  }

  sendJson(res, 404, { error: `Not found: ${pathname}` });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    const status = Number.isInteger(error?.status) ? error.status : 500;
    sendJson(res, status, { error: message, detail: message });
  });
});

installTerminalSocket(server, { workspaceRoot });

server.listen(port, host, () => {
  console.log(`Pando dev API listening on http://${host}:${port}`);
  console.log(`Repository root: ${workspaceRoot}`);
  console.log(`Runtime data: ${runtimeDataRoot}`);
});


