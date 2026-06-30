import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const GATEWAY_DIR = '.pandoshare/gateway';
const CHANNELS_FILE = 'channels.json';

export class LocalGatewayChannelStore {
  workspaceRoot;
  root;

  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot;
    this.root = join(workspaceRoot, GATEWAY_DIR);
  }

  async readChannels() {
    await mkdir(this.root, { recursive: true });
    try {
      const text = await readFile(join(this.root, CHANNELS_FILE), 'utf8');
      const parsed = JSON.parse(text);
      const rows = Array.isArray(parsed?.channels) ? parsed.channels : [];
      return rows.map((row) => normalizeChannel(row)).filter(Boolean);
    } catch {
      return [];
    }
  }

  async publicChannels(platformStatus = {}) {
    const channels = await this.readChannels();
    return channels.map((channel) => publicChannel(channel, platformStatus[channel.id]));
  }

  async saveChannel(input) {
    const channels = await this.readChannels();
    const existing = channels.find((channel) => channel.id === input.id);
    const channel = normalizeChannel(input, existing);
    if (!channel) throw new Error('Invalid gateway channel.');
    const nextChannels = channels.some((row) => row.id === channel.id)
      ? channels.map((row) => (row.id === channel.id ? channel : row))
      : [channel, ...channels];
    await mkdir(this.root, { recursive: true });
    await writeFile(
      join(this.root, CHANNELS_FILE),
      `${JSON.stringify({ version: 1, updatedAtMs: Date.now(), channels: nextChannels }, null, 2)}\n`,
      'utf8',
    );
    return channel;
  }
}

export function publicChannel(channel, status) {
  return {
    id: channel.id,
    kind: channel.kind,
    enabled: channel.enabled,
    domain: channel.domain,
    appId: channel.appId,
    appSecretSet: Boolean(channel.appSecret),
    allowedUsers: channel.allowedUsers,
    allowAllUsers: channel.allowAllUsers,
    allowGroupMessages: channel.allowGroupMessages,
    groupSessionsPerUser: channel.groupSessionsPerUser,
    updatedAtMs: channel.updatedAtMs,
    status: status?.state,
    statusUpdatedAtMs: status?.updatedAtMs,
    error: status?.error,
  };
}

function normalizeChannel(input, existing) {
  if (!input || typeof input !== 'object') return undefined;
  const kind = stringValue(input.kind ?? existing?.kind ?? 'feishu').toLowerCase();
  if (kind !== 'feishu' && kind !== 'lark') return undefined;
  const id = safeId(input.id ?? existing?.id ?? kind);
  if (!id) return undefined;
  const appId = stringValue(input.appId ?? existing?.appId);
  const appSecretInput = stringValue(input.appSecret);
  const appSecret = appSecretInput || existing?.appSecret || '';
  const allowedUsers = splitAllowedUsers(input.allowedUsers ?? existing?.allowedUsers);
  return {
    id,
    kind,
    enabled: input.enabled !== false,
    domain: normalizeDomain(input.domain ?? existing?.domain ?? kind),
    appId,
    appSecret,
    allowedUsers,
    allowAllUsers: input.allowAllUsers === true,
    allowGroupMessages: input.allowGroupMessages === true,
    groupSessionsPerUser: input.groupSessionsPerUser !== false,
    updatedAtMs: Date.now(),
  };
}

function splitAllowedUsers(value) {
  const rows = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n|,/) : [];
  return [...new Set(rows.map((row) => String(row).trim()).filter(Boolean))];
}

function normalizeDomain(value) {
  return String(value).toLowerCase() === 'lark' ? 'lark' : 'feishu';
}

function stringValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function safeId(value) {
  const id = stringValue(value);
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : undefined;
}
