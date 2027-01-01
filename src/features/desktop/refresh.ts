export const refreshMinutes = [0, 1, 5, 15, 30, 60] as const
export type RefreshMinutes = (typeof refreshMinutes)[number]

export function normalizeRefresh(value: unknown): RefreshMinutes {
  return refreshMinutes.find((minutes) => minutes === value) ?? 5
}
