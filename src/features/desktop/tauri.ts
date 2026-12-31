export const invoke = (
  globalThis as typeof globalThis & {
    __TAURI__?: {
      core?: { invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown> }
    }
  }
).__TAURI__?.core?.invoke

export const isDesktop = Boolean(invoke)
