export const compactActivityPreview = (value: string | undefined, maxChars = 180) => {
  if (!value) return undefined
  const compact = value.replace(/\s+/g, ' ').trim()

  return compact.length > maxChars ? `${compact.slice(0, maxChars - 1)}...` : compact
}
