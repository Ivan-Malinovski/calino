import { Capacitor } from '@capacitor/core'
import { isHeadless } from '@/lib/headlessBridge'

/** The desktop app or a browser tab. Android has its own background sync. */
export const isOpenPage = () => !Capacitor.isNativePlatform() && !isHeadless()
