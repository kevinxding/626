import type { GatewayChannelInput, UiGatewayChannel } from './types'
import { asArray, asNumber, asString, firstArray, isRecord, jsonRequest, unwrapData } from './core'

const normalizeGatewayChannel = (value: unknown): UiGatewayChannel | undefined => {
  if (!isRecord(value)) return undefined
  const id = asString(value.id)
  const kind = asString(value.kind)
  if (!id || (kind !== 'feishu' && kind !== 'lark')) return undefined
  return {
    id,
    kind,
    enabled: value.enabled !== false,
    domain: asString(value.domain),
    appId: asString(value.appId),
    appSecretSet: Boolean(value.appSecretSet),
    allowedUsers: asArray(value.allowedUsers).map((item) => (typeof item === 'string' ? item : undefined)).filter(Boolean) as string[],
    allowAllUsers: Boolean(value.allowAllUsers),
    allowGroupMessages: Boolean(value.allowGroupMessages),
    groupSessionsPerUser: value.groupSessionsPerUser !== false,
    status: asString(value.status),
    statusUpdatedAtMs: asNumber(value.statusUpdatedAtMs),
    error: asString(value.error),
    updatedAtMs: asNumber(value.updatedAtMs),
  }
}

export async function loadGatewayChannels(): Promise<UiGatewayChannel[] | undefined> {
  const response = await jsonRequest<unknown>('/api/gateway/channels')
  const data = unwrapData(response)
  const rows = firstArray(isRecord(data) ? data.channels : undefined, data)
    .map(normalizeGatewayChannel)
    .filter((channel): channel is UiGatewayChannel => Boolean(channel))

  return rows.length > 0 ? rows : undefined
}

export async function saveGatewayChannel(input: GatewayChannelInput): Promise<UiGatewayChannel | undefined> {
  const response = await jsonRequest<unknown>('/api/gateway/channels', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  const data = unwrapData(response)
  const channel = isRecord(data) && 'channel' in data ? data.channel : data

  return normalizeGatewayChannel(channel)
}
