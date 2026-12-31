import { useEffect } from 'react'
import { create } from 'zustand'
import { invoke } from './tauri'
import './windowEffects.css'

export type Material = 'solid' | 'mica' | 'blur'
export type MiniEffect = { material: Exclude<Material, 'solid'>; windows: boolean; dark: boolean }
type Choices = { main: Material; mini: Material }
type Support = 'windows' | 'wayland' | 'disabled' | 'unsupported'
type State = {
  choices: Choices
  support?: Support
  busy: boolean
  error: boolean
  mini?: MiniEffect
}

const storageKey = 'calino-window-effects'
const solid: Choices = { main: 'solid', mini: 'solid' }

export const useWindowEffects = create<State>(() => ({
  choices: solid,
  busy: false,
  error: false,
}))

function saved(): Choices {
  try {
    const choices = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    const valid = (value: unknown) => value === 'solid' || value === 'mica' || value === 'blur'
    if (valid(choices?.main) && valid(choices?.mini))
      return { main: choices.main, mini: choices.mini }
  } catch {
    // Invalid local preferences must not expose the desktop behind the window.
  }
  return solid
}

// Serialize changes from the controls, the compositor and the appearance watcher.
// Re-read saved choices after earlier requests finish so a focus event cannot undo an edit.
let pending = Promise.resolve()
export function applyEffects(edit?: Choices): void {
  if (!invoke) return
  if (edit) useWindowEffects.setState({ busy: true })
  pending = pending.then(async () => {
    const root = document.documentElement
    const dark = root.dataset.theme === 'dark'
    const choices = edit ?? saved()
    const reduced = window.matchMedia(reduceQuery).matches
    const desired = reduced ? solid : choices
    try {
      const result = await invoke?.('set_window_effects', { ...desired, dark })
      const support = reduced ? 'disabled' : result
      const available = support === 'windows' || support === 'wayland'
      const effective = (material: Material) =>
        !available || (material === 'mica' && support !== 'windows') ? 'solid' : material
      const main = effective(choices.main)
      const mini = effective(choices.mini)
      if (edit && available) localStorage.setItem(storageKey, JSON.stringify(choices))
      if (main === 'solid') delete root.dataset.windowMaterial
      else root.dataset.windowMaterial = main
      root.toggleAttribute('data-wayland-blur', support === 'wayland' && main === 'blur')
      useWindowEffects.setState({
        choices: edit && !available ? saved() : choices,
        support: available || support === 'disabled' ? support : 'unsupported',
        mini:
          mini === 'solid' ? undefined : { material: mini, windows: support === 'windows', dark },
        error: false,
      })
    } catch {
      delete root.dataset.windowMaterial
      root.removeAttribute('data-wayland-blur')
      useWindowEffects.setState({ mini: undefined, error: true })
    } finally {
      if (edit) useWindowEffects.setState({ busy: false })
    }
  })
}

const reduceQuery = '(prefers-reduced-transparency: reduce), (forced-colors: active)'

export function useDesktopEffects(): void {
  useEffect(() => {
    if (!invoke) return
    const refresh = () => applyEffects()
    const observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    const media = window.matchMedia(reduceQuery)
    media.addEventListener('change', refresh)
    window.addEventListener('calino-effects-changed', refresh)
    window.addEventListener('focus', refresh)
    refresh()
    return () => {
      observer.disconnect()
      media.removeEventListener('change', refresh)
      window.removeEventListener('calino-effects-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
}
