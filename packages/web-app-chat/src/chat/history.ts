import {
  ClientEvent,
  KnownMembership,
  MatrixClient,
  MatrixEvent,
  MatrixEventEvent,
  ReceivedToDeviceMessage
} from 'matrix-js-sdk'
import type { IMegolmSessionData } from 'matrix-js-sdk/lib/@types/crypto'

/**
 * Lets people read encrypted messages that were sent before their browser had keys: when somebody
 * is written to before they ever opened the chat, or is added to a group later.
 *
 * End-to-end encryption gives the key of a message only to the devices that exist when it is sent.
 * So a browser that cannot read a message asks the other members of that chat for its key, and
 * any of them who is online hands it over, encrypted for that browser. Nobody has to do anything;
 * until the answer arrives, the message shows as "cannot be shown yet".
 *
 * Keys are only given to members of the chat the message is in, the same people the chat server
 * shows the message to.
 */
const REQUEST = 'eu.opencloud.chat.key_request'
const KEYS = 'eu.opencloud.chat.keys'
const MAX_MEMBERS_ASKED = 30
const KEYS_PER_MESSAGE = 40

interface KeyRequest {
  room_id: string
  session_ids: string[]
  device_id: string
}

interface KeysMessage {
  room_id: string
  keys: IMegolmSessionData[]
}

function isJoined(client: MatrixClient, roomId: string, userId: string) {
  return client.getRoom(roomId)?.getMember(userId)?.membership === KnownMembership.Join
}

export function shareKeysOnRequest(client: MatrixClient) {
  const crypto = client.getCrypto()
  if (!crypto) {
    return
  }
  const me = client.getUserId() ?? ''
  const asked = new Set<string>()
  const waiting = new Map<string, Set<string>>()
  let timer: ReturnType<typeof setTimeout> | undefined

  // --- the browser that cannot read a message asks for its key ---

  async function ask() {
    timer = undefined
    for (const [roomId, sessionIds] of waiting) {
      waiting.delete(roomId)
      const room = client.getRoom(roomId)
      if (!room) {
        continue
      }
      await room.loadMembersIfNeeded().catch(() => false)
      const members = room.getJoinedMembers().slice(0, MAX_MEMBERS_ASKED)
      const request: KeyRequest = {
        room_id: roomId,
        session_ids: [...sessionIds],
        device_id: client.getDeviceId() ?? ''
      }
      const targets = new Map(members.map((member) => [member.userId, new Map([['*', request]])]))
      await client
        .sendToDevice(REQUEST, targets)
        .catch((error) => console.warn('chat: key request failed', error))
    }
  }

  function onDecrypted(event: MatrixEvent) {
    const roomId = event.getRoomId()
    const sessionId = event.getWireContent().session_id as string | undefined
    if (!event.isDecryptionFailure() || !roomId || !sessionId || asked.has(sessionId)) {
      return
    }
    asked.add(sessionId)
    if (!waiting.has(roomId)) {
      waiting.set(roomId, new Set())
    }
    waiting.get(roomId)?.add(sessionId)
    // the backup of the user's own keys gets a moment to deliver first
    timer ??= setTimeout(() => void ask(), 2500)
  }

  // --- a member who has the key answers ---

  async function answer(sender: string, request: KeyRequest) {
    const { room_id: roomId, session_ids: sessionIds, device_id: deviceId } = request
    if (!roomId || !Array.isArray(sessionIds) || !deviceId) {
      return
    }
    if ((sender === me && deviceId === client.getDeviceId()) || !isJoined(client, roomId, sender)) {
      return
    }
    // only for a device that really belongs to the person who asks
    const status = await crypto.getDeviceVerificationStatus(sender, deviceId)
    if (!status?.signedByOwner) {
      await crypto.getUserDeviceInfo([sender], true)
      if (!(await crypto.getDeviceVerificationStatus(sender, deviceId))?.signedByOwner) {
        return
      }
    }
    const wanted = new Set(sessionIds)
    const keys = (await crypto.exportRoomKeys()).filter(
      (key) => key.room_id === roomId && wanted.has(key.session_id)
    )
    for (let i = 0; i < keys.length; i += KEYS_PER_MESSAGE) {
      const message: KeysMessage = { room_id: roomId, keys: keys.slice(i, i + KEYS_PER_MESSAGE) }
      const batch = await crypto.encryptToDeviceMessages(
        KEYS,
        [{ userId: sender, deviceId }],
        message
      )
      await client.queueToDevice(batch)
    }
  }

  // --- the browser that asked takes the key, and the message becomes readable ---

  async function accept(sender: string, { room_id: roomId, keys }: KeysMessage) {
    if (
      !roomId ||
      !Array.isArray(keys) ||
      !isJoined(client, roomId, me) ||
      !client.getRoom(roomId)?.getMember(sender)
    ) {
      return
    }
    await crypto.importRoomKeys(
      keys.filter((key) => key.room_id === roomId && asked.has(key.session_id))
    )
  }

  client.on(MatrixEventEvent.Decrypted, onDecrypted)
  client.on(
    ClientEvent.ReceivedToDeviceMessage,
    ({ message, encryptionInfo }: ReceivedToDeviceMessage) => {
      if (message.type === REQUEST) {
        void answer(message.sender, message.content as KeyRequest).catch((error) =>
          console.warn('chat: key answer failed', error)
        )
      } else if (message.type === KEYS && encryptionInfo) {
        void accept(message.sender, message.content as KeysMessage).catch((error) =>
          console.warn('chat: key import failed', error)
        )
      }
    }
  )
}
