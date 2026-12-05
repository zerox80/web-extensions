import { urlJoin } from '@opencloud-eu/web-client'
import { useConfigStore } from '@opencloud-eu/web-pkg'
import { computed, ref, unref } from 'vue'
import { OpenTalkConfig, OpenTalkConfigSchema } from '../types'

const config = ref<OpenTalkConfig>(OpenTalkConfigSchema.parse({}))

export function setOpenTalkConfig(applicationConfig: unknown) {
  config.value = OpenTalkConfigSchema.parse(applicationConfig ?? {})
}

/**
 * The OpenTalk frontend next to the given server: the first host label is replaced by `talk`, the
 * port is kept. https://cloud.example.com:8443 becomes https://talk.example.com:8443.
 */
export function deriveFrontendUrl(serverUrl: string) {
  const url = new URL(serverUrl)
  const labels = url.hostname.split('.')
  url.hostname = labels.length > 2 ? ['talk', ...labels.slice(1)].join('.') : `talk.${url.hostname}`
  return url.origin
}

export function useOpenTalkConfig() {
  const configStore = useConfigStore()

  const frontendUrl = computed(() => {
    const configured = unref(config).frontendUrl
    return (configured ?? deriveFrontendUrl(configStore.serverUrl)).replace(/\/+$/, '')
  })
  const apiUrl = computed(() => urlJoin(configStore.serverUrl, unref(config).apiPath))

  /** Link to a meeting that anybody may get, guests included. */
  function roomUrl(roomId: string) {
    return `${unref(frontendUrl)}/room/${encodeURIComponent(roomId)}`
  }

  /**
   * Link to a meeting for the current user. The OpenTalk frontend signs them in with their OpenCloud
   * session at the shared identity provider instead of offering the guest lobby.
   */
  function userRoomUrl(roomId: string) {
    return `${roomUrl(roomId)}?sign_in=auto`
  }

  return { config, frontendUrl, apiUrl, roomUrl, userRoomUrl }
}
