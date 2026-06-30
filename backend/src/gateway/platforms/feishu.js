import { Client, Domain, EventDispatcher, LoggerLevel, WSClient } from '@larksuiteoapi/node-sdk';

const DEFAULT_APP_ID_ENV = 'FEISHU_APP_ID';
const DEFAULT_APP_SECRET_ENV = 'FEISHU_APP_SECRET';
const DEFAULT_REPLY_CHUNK_CHARS = 3500;

export function createFeishuGatewayAdapter(input) {
  const options = normalizeFeishuOptions(input);
  const client = new Client({
    appId: options.appId,
    appSecret: options.appSecret,
    domain: options.domain,
    loggerLevel: LoggerLevel.warn,
  });
  let wsClient;

  async function start() {
    await input.onStatus?.(status('starting'));
    const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.warn }).register({
      'im.message.receive_v1': handleMessage,
    });
    wsClient = new WSClient({
      appId: options.appId,
      appSecret: options.appSecret,
      domain: options.domain,
      loggerLevel: LoggerLevel.warn,
      source: 'pando-agent-gateway',
      onReady: () => {
        void input.onStatus?.(status('connected'));
      },
      onReconnecting: () => {
        void input.onStatus?.(status('reconnecting'));
      },
      onReconnected: () => {
        void input.onStatus?.(status('connected'));
      },
      onError: (error) => {
        void input.onStatus?.(status('error', error instanceof Error ? error.message : String(error)));
      },
    });
    await wsClient.start({ eventDispatcher: dispatcher });
  }

  async function stop() {
    wsClient?.close({ force: true });
    await input.onStatus?.(status('stopped'));
  }

  async function handleMessage(event) {
    const message = event?.message;
    if (!message?.chat_id || !message.message_id) return;
    if (event.sender?.sender_type && event.sender.sender_type !== 'user') return;

    const chatType = String(message.chat_type ?? 'unknown');
    if (chatType !== 'p2p' && !options.allowGroupMessages) return;

    const senderId = event.sender?.sender_id ?? {};
    const userId = senderId.open_id ?? senderId.user_id ?? senderId.union_id;
    if (!isAllowedUser(senderId, options)) {
      await sendText(message.chat_id, 'This Feishu user is not allowed to use this PandoShare gateway.');
      return;
    }

    if (message.message_type !== 'text') {
      await sendText(message.chat_id, 'Only text messages are supported by the Feishu gateway for now.');
      return;
    }

    const text = extractText(message.content);
    if (!text) return;

    void processTextMessage({
      platform: 'feishu',
      channelId: options.channelId,
      text,
      chatId: message.chat_id,
      chatType,
      userId,
      userName: undefined,
      sourceMessageId: message.message_id,
      sourceEventId: event.event_id,
      groupSessionsPerUser: options.groupSessionsPerUser,
    }).catch((error) => {
      const text = error instanceof Error ? error.message : String(error);
      void input.onStatus?.(status('error', text));
    });
  }

  async function processTextMessage(payload) {
    try {
      const result = await input.onMessage(payload);
      if (result?.shouldReply === false) return;
      await sendText(payload.chatId, result?.finalText || 'Done.');
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      await sendText(payload.chatId, `Task failed: ${text}`);
      throw error;
    }
  }

  async function sendText(chatId, text) {
    for (const chunk of chunkText(text, options.replyChunkChars)) {
      const response = await client.im.message.create({
        params: { receive_id_type: 'chat_id' },
        data: {
          receive_id: chatId,
          msg_type: 'text',
          content: JSON.stringify({ text: chunk }),
        },
      });
      if (typeof response?.code === 'number' && response.code !== 0) {
        throw new Error(`Feishu send failed: ${response.msg ?? `code ${response.code}`}`);
      }
    }
  }

  return {
    id: options.channelId,
    kind: 'feishu',
    start,
    stop,
    status,
  };
}

function normalizeFeishuOptions(input) {
  const channel = input.channel ?? {};
  const appIdEnv = envKey(channel.appIdEnv, DEFAULT_APP_ID_ENV);
  const appSecretEnv = envKey(channel.appSecretEnv, DEFAULT_APP_SECRET_ENV);
  const appId = stringValue(channel.appId) || requiredEnv(appIdEnv, `gateway.channels.${input.channelId}.appIdEnv`);
  const appSecret =
    stringValue(channel.appSecret) || requiredEnv(appSecretEnv, `gateway.channels.${input.channelId}.appSecretEnv`);
  const allowedUsers = uniqueStrings([...(input.globalAllowedUsers ?? []), ...(channel.allowedUsers ?? [])]);
  return {
    channelId: input.channelId,
    appId,
    appSecret,
    domain: normalizeDomain(channel.domain, channel.kind),
    allowedUsers,
    allowAllUsers: channel.allowAllUsers === true,
    allowGroupMessages: channel.allowGroupMessages === true,
    groupSessionsPerUser: channel.groupSessionsPerUser !== false,
    replyChunkChars:
      typeof channel.replyChunkChars === 'number' && Number.isInteger(channel.replyChunkChars) && channel.replyChunkChars > 0
        ? channel.replyChunkChars
        : DEFAULT_REPLY_CHUNK_CHARS,
  };
}

function isAllowedUser(senderId, options) {
  if (options.allowAllUsers) return true;
  const candidates = [senderId.open_id, senderId.user_id, senderId.union_id].filter(Boolean);
  return candidates.some((id) => options.allowedUsers.includes(id));
}

function extractText(content) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return String(content ?? '').trim();
  }
  return String(parsed?.text ?? '')
    .replace(/<at\b[^>]*>.*?<\/at>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .trim();
}

function chunkText(value, chunkSize) {
  const text = String(value ?? '').trim() || 'Done.';
  const chunks = [];
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    chunks.push(text.slice(offset, offset + chunkSize));
  }
  return chunks;
}

function status(state, error) {
  return {
    kind: 'feishu',
    state,
    updatedAtMs: Date.now(),
    ...(error ? { error } : {}),
  };
}

function normalizeDomain(value, kind) {
  if (String(value ?? kind).toLowerCase() === 'lark') return Domain.Lark;
  return Domain.Feishu;
}

function envKey(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function stringValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function requiredEnv(key, label) {
  const value = process.env[key]?.trim();
  if (!value) {
    throw new Error(`${label} requires environment variable ${key}`);
  }
  return value;
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))];
}
