import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { QueryEngine } from '../QueryEngine.js';
import { loadProjectConfig } from '../services/config/index.js';
import { createGuiBackendFromMcpConnections } from '../services/gui/index.js';
import { closeMcpConnections } from '../services/mcp/index.js';
import { LocalThreadStore } from '../services/threadStore/index.js';
import { createRuntimeToolRegistry } from '../tools.js';

const DEFAULT_GATEWAY_MAX_TOKENS = 16_384;

export async function runGatewayAgent(input) {
  const sessionId = `gateway_${input.platform}_${Date.now()}_${shortId()}`;
  const threadId =
    input.threadId ??
    gatewayThreadId({
      platform: input.platform,
      channelId: input.channelId,
      chatId: input.chatId,
      chatType: input.chatType,
      userId: input.userId,
      groupSessionsPerUser: input.groupSessionsPerUser,
    });
  const config = await loadWorkspaceConfig(input.workspaceRoot);
  await ensureGatewayThread({
    workspaceRoot: input.workspaceRoot,
    threadId,
    sessionId,
    title: input.title ?? gatewayTitle(input),
    config,
  });
  const runtimeTools = await createRuntimeToolRegistry({
    config,
    mcp: { sessionId },
  });
  let runId;

  try {
    const guiBackend = createGuiBackendFromMcpConnections(runtimeTools.mcpConnections);
    const engine = new QueryEngine({
      cwd: input.workspaceRoot,
      sessionId,
      threadId,
      registry: runtimeTools.registry,
      title: input.title ?? gatewayTitle(input),
      config,
      maxTokens: input.maxTokens ?? DEFAULT_GATEWAY_MAX_TOKENS,
      onEvent: (event) => {
        if (event.type === 'run_started' && typeof event.runId === 'string') {
          runId = event.runId;
        }
        return input.onEvent?.(event);
      },
      metadata: {
        workspaceId: input.workspaceId,
        gateway: {
          platform: input.platform,
          channelId: input.channelId,
          chatId: input.chatId,
          chatType: input.chatType,
          userId: input.userId,
          sourceMessageId: input.sourceMessageId,
        },
        guiBackend,
      },
    });
    const output = await engine.submitMessage(input.text);
    return {
      threadId,
      runId,
      finalText: output.finalText,
    };
  } finally {
    closeMcpConnections(runtimeTools.mcpConnections);
  }
}

async function ensureGatewayThread(input) {
  const store = new LocalThreadStore(input.workspaceRoot);
  try {
    await store.openThread(input.threadId, input.sessionId);
    return;
  } catch (error) {
    if (!isMissingThreadMetadata(error)) {
      throw error;
    }
  }

  await store.createThread({
    threadId: input.threadId,
    sessionId: input.sessionId,
    title: input.title,
    titleSource: 'gateway',
    cwd: input.workspaceRoot,
    permissions: input.config?.permissions,
  });
}

function isMissingThreadMetadata(error) {
  return error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';
}

export function gatewayThreadId(input) {
  const chatScope =
    input.groupSessionsPerUser !== false && input.chatType !== 'p2p'
      ? `${input.chatId}:${input.userId ?? 'unknown'}`
      : input.chatId;
  return `gateway_${input.platform}_${hashStable(`${input.channelId}:${input.chatType}:${chatScope}`)}`;
}

async function loadWorkspaceConfig(workspaceRoot) {
  const projectConfig = await loadProjectConfig(workspaceRoot, readFileIfExists);
  return projectConfig?.config ?? {};
}

async function readFileIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function gatewayTitle(input) {
  const source = input.userName?.trim() || input.chatName?.trim() || input.chatId;
  return `${capitalize(input.platform)} ${source}`.slice(0, 80);
}

function capitalize(value) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : 'Gateway';
}

function hashStable(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 20);
}

function shortId() {
  return Math.random().toString(36).slice(2, 8);
}
