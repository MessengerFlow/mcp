export function approvalRedirect(approvalUrl: string, params: unknown): string {
  const url = new URL(approvalUrl)
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries((params ?? {}) as Record<string, unknown>)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (typeof entry === 'string') search.append(name, entry)
    }
  }
  url.search = search.toString()
  return url.href
}
