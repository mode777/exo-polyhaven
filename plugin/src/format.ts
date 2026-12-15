export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat().format(value)
}

export function formatDimensions(
  dimensions: [number, number] | null | undefined,
  fallbackMax?: [number, number] | null,
): string {
  const pair = dimensions ?? fallbackMax ?? null
  if (!pair) return '—'
  const [width, height] = pair
  const toMetres = (value: number) => {
    if (value >= 1000) {
      const metres = value / 1000
      return `${Number.isInteger(metres) ? metres : metres.toFixed(1)} m`
    }
    return `${Math.round(value)} mm`
  }
  if (width === height) return toMetres(width)
  return `${toMetres(width)} × ${toMetres(height)}`
}

export function formatMaxResolution(pair: [number, number] | null | undefined): string {
  if (!pair) return '—'
  const max = Math.max(pair[0], pair[1])
  if (max >= 1000) return `${Math.round(max / 1000)}K px`
  return `${Math.round(max)} px`
}

export function formatDate(epochSeconds: number, locale?: string): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return '—'
  const date = new Date(epochSeconds * 1000)
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

export function formatAuthors(authors: Record<string, string>): string {
  const names = Object.keys(authors)
  return names.length > 0 ? names.join(', ') : 'Unknown'
}
