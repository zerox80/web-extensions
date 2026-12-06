import { onBeforeUnmount, onMounted } from 'vue'
import { syncTeams } from '../chat/teams'
import { useChatAccess } from './useChatAccess'

const every = 3 * 60_000

/**
 * Keeps the teams of the user in line with their Spaces while the Chat app is open: when it is
 * opened, when the user comes back to its tab, and now and then.
 */
export function useTeams() {
  const access = useChatAccess()
  let timer: ReturnType<typeof setInterval> | undefined

  function sync() {
    void syncTeams(access)
  }

  function syncWhenVisible() {
    if (document.visibilityState === 'visible') {
      sync()
    }
  }

  onMounted(() => {
    sync()
    timer = setInterval(syncWhenVisible, every)
    document.addEventListener('visibilitychange', syncWhenVisible)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', syncWhenVisible)
  })
}
