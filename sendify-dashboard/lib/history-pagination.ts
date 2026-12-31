export const HISTORY_PAGE_SIZE = 25

export function isHistoryCursor(value: string) {
  return value.length <= 4096 && /^(?:member|project):[^\s]+$/.test(value)
}
