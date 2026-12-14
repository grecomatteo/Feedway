import { isAppleTouch } from '~/utils/apple-keyboard'

/**
 * «Installa l'app» in the person's menu (plan 10, Task 8, choice 11). Where the browser offers
 * the install (Chrome on Android, `beforeinstallprompt`) the entry opens its prompt; on an iPhone
 * or iPad, which has no prompt, it opens the page that shows the steps in Safari. Nothing when
 * the panel already runs as the app, or when the browser offers no way.
 */
export function useInstallApp() {
  const pwa = usePWA()
  const hydrated = useHydrated()
  const apple = computed(() => {
    if (!hydrated.value) return false
    return isAppleTouch(navigator)
  })
  const offer = computed<'prompt' | 'steps' | null>(() => {
    if (pwa.isPWAInstalled !== false) return null
    if (pwa.showInstallPrompt) return 'prompt'
    return apple.value ? 'steps' : null
  })
  async function install() {
    await pwa.install()
  }
  return { offer, install }
}
