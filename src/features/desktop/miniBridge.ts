export type Scope = 'this' | 'future' | 'all'
export type EditorValues = {
  title: string
  location: string
  description: string
  date: string
  time: string
  endDate: string
  endTime: string
}
export type EditorModel = {
  id: string
  heading: string
  task: boolean
  recurring: boolean
  readOnly: boolean
  values: EditorValues
}
export type Model = {
  month: string
  date: string
  heading: string
  weekdays: string[]
  labels: Record<string, string>
  theme: Record<string, string>
  days: { id: string; number: number; muted: boolean; colors: (string | undefined)[] }[]
  agenda: { id: string; heading: string; time: string; title: string; color?: string }[]
  busy: boolean
  message: string
  /** The entry just added, to offer editing it. */
  added?: string
  editor?: EditorModel
}
export type Action =
  | { type: 'previous' | 'next' | 'today' | 'ready' | 'cancel' }
  | { type: 'select' | 'save' | 'edit'; value: string }
  | { type: 'update'; id: string; values: EditorValues; scope: Scope }
  | { type: 'delete'; id: string; scope: Scope }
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
