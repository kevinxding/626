import type { UiMcpServer, UiMcpServerCheck, UiMcpServersSnapshot } from './types'
import { asArray, asNumber, asString, isRecord, jsonRequest, unwrapData } from './core'

const normalizeMcpServerCheck = (value: unknown): UiMcpServerCheck | undefined => {
  if (!isRecord(value)) return undefined
  return {
    ok: typeof value.ok === 'boolean' ? value.ok : undefined,
    kind: asString(value.kind),
    command: asString(value.command),
    value: asString(value.value),
    resolvedPath: asString(value.resolvedPath),
    message: asString(value.message),
  }
}

const normalizeMcpServer = (value: unknown): UiMcpServer | undefined => {
  if (!isRecord(value)) return undefined
  const id = asString(value.id) ?? asString(value.name)
  const name = asString(value.name) ?? id
  const command = asString(value.command)

  if (!id || !name || !command) return undefined

  return {
    id,
    name,
    enabled: value.enabled !== false,
    status: asString(value.status) ?? 'configured',
    command,
    args: asArray(value.args).map((item) => (typeof item === 'string' ? item : undefined)).filter(Boolean) as string[],
    startupTimeoutSec: asNumber(value.startupTimeoutSec),
    messageFormat: asString(value.messageFormat),
    commandCheck: normalizeMcpServerCheck(value.commandCheck),
    entryCheck: normalizeMcpServerCheck(value.entryCheck),
  }
}


export async function loadMcpServers(): Promise<UiMcpServersSnapshot | undefined> {
  const response = await jsonRequest<unknown>('/api/mcp/servers')
  const data = unwrapData(response)
  if (!isRecord(data)) return undefined

  const servers = asArray(data.servers)
    .map(normalizeMcpServer)
    .filter((server): server is UiMcpServer => Boolean(server))

  return {
    configPath: asString(data.configPath),
    count: asNumber(data.count) ?? servers.length,
    servers,
  }
}
