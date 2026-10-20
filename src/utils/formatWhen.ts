/** "20 Oct 2026, 14:05" in the user's locale. */
export function formatWhen(iso: string | number): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
