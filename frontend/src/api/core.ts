export type AnyRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined

export const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export const unwrapData = (value: unknown): unknown => {
  if (!isRecord(value)) {
    return value
  }

  if ('data' in value) {
    return value.data
  }

  return value
}

export const firstArray = (...values: unknown[]): unknown[] => {
  for (const value of values) {
    const rows = asArray(value)

    if (rows.length > 0) {
      return rows
    }
  }

  return []
}

export const unwrapOkRecord = (value: unknown): AnyRecord | undefined => {
  const data = unwrapData(value)

  return isRecord(data) ? data : undefined
}

export class ApiRequestError extends Error {
  readonly url: string
  readonly status?: number

  constructor(message: string, url: string, status?: number) {
    super(message)
    this.name = 'ApiRequestError'
    this.url = url
    this.status = status
  }
}

export async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T | undefined> {
  let response: Response

  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ApiRequestError(`API request failed for ${url}: ${message}`, url)
  }

  if (!response.ok) {
    let detail: string | undefined
    try {
      detail = await response.text()
    } catch {
      detail = undefined
    }

    const suffix = detail ? ` - ${detail.slice(0, 300)}` : ''
    throw new ApiRequestError(`API request failed for ${url}: HTTP ${response.status}${suffix}`, url, response.status)
  }

  if (response.status === 204) {
    return undefined
  }

  try {
    return (await response.json()) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ApiRequestError(`API response was not valid JSON for ${url}: ${message}`, url, response.status)
  }
}

export const formatDateTime = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.trim()) {
    return value
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)

    if (!Number.isNaN(date.getTime())) {
      const yyyy = date.getFullYear()
      const mm = String(date.getMonth() + 1).padStart(2, '0')
      const dd = String(date.getDate()).padStart(2, '0')
      const hh = String(date.getHours()).padStart(2, '0')
      const mi = String(date.getMinutes()).padStart(2, '0')
      const ss = String(date.getSeconds()).padStart(2, '0')

      return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`
    }
  }

  return undefined
}