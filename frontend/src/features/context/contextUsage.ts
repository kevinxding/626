export const DEFAULT_CONTEXT_CHARS_PER_TOKEN = 4

export type ContextUsage = {
  usedTokens?: number
  totalTokens?: number
  percentUsed?: number
  remainingPercent?: number
  estimated: boolean
  source: 'token_budget' | 'model_usage' | 'char_estimate' | 'model_metadata'
  updatedAtMs?: number
}

const clampPercent = (value: number) => Math.max(0, Math.min(100, value))

const roundContextPercent = (value: number) => {
  const clamped = clampPercent(value)

  if (clamped > 0 && clamped < 0.1) {
    return Number(clamped.toFixed(3))
  }

  if (clamped > 0 && clamped < 10) {
    return Number(clamped.toFixed(1))
  }

  return Math.round(clamped)
}

export const formatContextPercent = (value: number) => {
  const precision = value > 0 && value < 0.1 ? 3 : value > 0 && value < 10 ? 1 : 0
  return value.toFixed(precision).replace(/\.0+$|(\.\d*?)0+$/u, '$1')
}

const contextPercentUsed = (usedTokens: number | undefined, totalTokens: number | undefined) => {
  if (usedTokens === undefined || totalTokens === undefined || totalTokens <= 0) {
    return undefined
  }

  return roundContextPercent((usedTokens / totalTokens) * 100)
}

export const createContextUsage = (input: {
  usedTokens?: number
  totalTokens?: number
  estimated: boolean
  source: ContextUsage['source']
  updatedAtMs?: number
}): ContextUsage | undefined => {
  const usedTokens = input.usedTokens !== undefined ? Math.max(0, Math.round(input.usedTokens)) : undefined
  const totalTokens = input.totalTokens !== undefined ? Math.max(1, Math.round(input.totalTokens)) : undefined

  if (usedTokens === undefined && totalTokens === undefined) {
    return undefined
  }

  const percentUsed = contextPercentUsed(usedTokens, totalTokens)

  return {
    usedTokens,
    totalTokens,
    percentUsed,
    remainingPercent: percentUsed !== undefined ? roundContextPercent(100 - percentUsed) : undefined,
    estimated: input.estimated,
    source: input.source,
    updatedAtMs: input.updatedAtMs,
  }
}

const formatTokenAmount = (tokens: number | undefined) => {
  if (tokens === undefined) return '--'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens >= 10_000 ? 0 : 1)}K`

  return String(tokens)
}

export const describeContextUsage = (usage: ContextUsage | undefined) => {
  if (!usage) {
    return 'Context usage is waiting for backend events'
  }

  const prefix = usage.estimated ? 'Estimated' : 'Actual'
  const used = formatTokenAmount(usage.usedTokens)

  if (usage.percentUsed !== undefined && usage.remainingPercent !== undefined && usage.totalTokens !== undefined) {
    return [
      `${prefix}:`,
      `${formatContextPercent(usage.percentUsed)}% used`,
      `${formatContextPercent(usage.remainingPercent)}% remaining`,
      `${used} / ${formatTokenAmount(usage.totalTokens)} context`,
    ].join('\n')
  }

  if (usage.usedTokens !== undefined) {
    return [`${prefix}:`, `${used} context used`, 'model window unknown'].join('\n')
  }

  return 'Context usage is waiting for backend events'
}
