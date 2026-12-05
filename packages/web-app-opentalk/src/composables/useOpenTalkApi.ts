import { urlJoin } from '@opencloud-eu/web-client'
import { useClientService } from '@opencloud-eu/web-pkg'
import { unref } from 'vue'
import {
  NewMeeting,
  OpenTalkAsset,
  OpenTalkEvent,
  OpenTalkSharedFolder,
  OpenTalkUserProfile,
  OpenTalkUserSearchResult
} from '../types'
import { useOpenTalkConfig } from './useOpenTalkConfig'

/**
 * The OpenTalk controller API. Requests go through the same origin as OpenCloud Web and carry its
 * access token, which the controller accepts because both share the identity provider.
 */
export function useOpenTalkApi() {
  const clientService = useClientService()
  const { apiUrl } = useOpenTalkConfig()

  function url(path: string) {
    return urlJoin(unref(apiUrl), 'v1', path)
  }

  async function getMe() {
    const { data } = await clientService.httpAuthenticated.get<OpenTalkUserProfile>(url('users/me'))
    return data
  }

  async function listEvents() {
    const { data } = await clientService.httpAuthenticated.get<OpenTalkEvent[]>(url('events'), {
      params: { per_page: 100, invitees_max: 5 }
    })
    // the list also holds exceptions of recurring events, they have no room
    return data.filter((event) => !!event.room)
  }

  /** The event, with up to `inviteesMax` of its invitees (guests invited by email included). */
  async function getEvent(eventId: string, { inviteesMax = 0 }: { inviteesMax?: number } = {}) {
    const { data } = await clientService.httpAuthenticated.get<OpenTalkEvent>(
      url(`events/${encodeURIComponent(eventId)}`),
      { params: { invitees_max: inviteesMax } }
    )
    return data
  }

  /** The event a room belongs to, for rooms that are opened by link. */
  async function getRoomEvent(roomId: string) {
    const { data } = await clientService.httpAuthenticated.get<
      Pick<OpenTalkEvent, 'id' | 'title' | 'is_adhoc'>
    >(url(`rooms/${encodeURIComponent(roomId)}/event`))
    return data
  }

  async function createMeeting({ title, description, waitingRoom, sharedFolder }: NewMeeting) {
    const { data } = await clientService.httpAuthenticated.post<OpenTalkEvent>(url('events'), {
      title,
      description: description ?? '',
      is_time_independent: true,
      is_adhoc: true,
      waiting_room: waitingRoom ?? false,
      has_shared_folder: sharedFolder ?? false
    })
    return data
  }

  async function updateEvent(
    eventId: string,
    changes: Partial<Pick<OpenTalkEvent, 'title' | 'description'>>
  ) {
    const { data } = await clientService.httpAuthenticated.patch<OpenTalkEvent>(
      url(`events/${encodeURIComponent(eventId)}`),
      changes
    )
    return data
  }

  async function deleteEvent(eventId: string) {
    await clientService.httpAuthenticated.delete(url(`events/${encodeURIComponent(eventId)}`))
  }

  async function createSharedFolder(eventId: string) {
    const { data } = await clientService.httpAuthenticated.put<OpenTalkSharedFolder>(
      url(`events/${encodeURIComponent(eventId)}/shared_folder`)
    )
    return data
  }

  async function findUsers(query: string) {
    const { data } = await clientService.httpAuthenticated.get<OpenTalkUserSearchResult[]>(
      url('users/find'),
      { params: { q: query } }
    )
    return data
  }

  /**
   * Invites a user to an event. Users who have not used OpenTalk yet are invited by email; the
   * invitation becomes theirs when they first sign in.
   */
  async function invite(eventId: string, user: OpenTalkUserSearchResult) {
    const body =
      user.kind === 'registered' ? { invitee: user.id, role: 'user' } : { email: user.email }
    await clientService.httpAuthenticated.post(
      url(`events/${encodeURIComponent(eventId)}/invites`),
      body
    )
  }

  /** Files the meeting produced, newest first. */
  async function listRoomAssets(roomId: string) {
    const { data } = await clientService.httpAuthenticated.get<OpenTalkAsset[]>(
      url(`rooms/${encodeURIComponent(roomId)}/assets`)
    )
    return [...data].sort((a, b) => b.created_at.localeCompare(a.created_at))
  }

  async function downloadRoomAsset(roomId: string, assetId: string) {
    const { data } = await clientService.httpAuthenticated.get<ArrayBuffer>(
      url(`rooms/${encodeURIComponent(roomId)}/assets/${encodeURIComponent(assetId)}`),
      { responseType: 'arraybuffer' }
    )
    return data
  }

  return {
    getMe,
    listEvents,
    getEvent,
    getRoomEvent,
    updateEvent,
    createMeeting,
    deleteEvent,
    createSharedFolder,
    findUsers,
    invite,
    listRoomAssets,
    downloadRoomAsset
  }
}
