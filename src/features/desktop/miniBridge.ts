export type Model = {
  month: string
  date: string
  heading: string
  weekdays: string[]
  labels: Record<string, string>
  theme: Record<string, string>
  days: { id: string; number: number; muted: boolean; colors: (string | undefined)[] }[]
  agenda: { heading: string; time: string; title: string; color?: string }[]
  busy: boolean
  message: string
}
export type Action =
  { type: 'previous' | 'next' | 'today' | 'ready' } | { type: 'select' | 'save'; value: string }
export function native(cmd: string, args: Record<string, unknown>) {
  return (
    window as Window & {
      __TAURI__?: {
        core: { invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown> }
      }
    }
  ).__TAURI__?.core.invoke(cmd, args)
}
export function send(message: Action | Model | { saved: string }) {
  void native('mini_message', { message })
}
