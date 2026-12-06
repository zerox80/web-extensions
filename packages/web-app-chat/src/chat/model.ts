import {
  EventStatus,
  EventType,
  KnownMembership,
  MatrixClient,
  MatrixEvent,
  NotificationCountType,
  RelationType,
  Room
} from 'matrix-js-sdk'
import {
  ChatMessage,
  Conversation,
  FILES_FIELD,
  MEETING_FIELD,
  Presence,
  Reaction,
  SharedFile,
  SharedMeeting,
  Team
} from './types'

/** The id of the OpenCloud user behind a user of the chat server. */
export function openCloudUserId(userId: string) {
  return userId.slice(1, userId.lastIndexOf(':'))
}

function presenceOf(client: MatrixClient, userId: string): Presence {
  const user = client.getUser(userId)
  if (user?.presence === 'online') {
    return 'online'
  }
  return user?.presence === 'unavailable' ? 'away' : 'offline'
}

/** The rooms that are chats with one person, by room id. */
function directPeers(client: MatrixClient) {
  const peers = new Map<string, string>()
  const direct = (client.getAccountData(EventType.Direct)?.getContent() ?? {}) as Record<
    string,
    string[]
  >
  for (const [userId, roomIds] of Object.entries(direct)) {
    for (const roomId of roomIds ?? []) {
      peers.set(roomId, userId)
    }
  }
  return peers
}

function isEdit(event: MatrixEvent) {
  return event.isRelation(RelationType.Replace)
}

function isLocked(event: MatrixEvent) {
  return event.isDecryptionFailure() || event.getType() === EventType.RoomMessageEncrypted
}

function isShownMessage(event: MatrixEvent) {
  if (event.isRedacted() || isEdit(event)) {
    return false
  }
  return event.getType() === EventType.RoomMessage || isLocked(event)
}

// Older Matrix apps repeat the message that is answered as quoted lines at the top.
function withoutQuote(body: string, isReply: boolean) {
  if (!isReply || !body.startsWith('> ')) {
    return body
  }
  const lines = body.split('\n')
  let i = 0
  while (i < lines.length && lines[i].startsWith('> ')) {
    i++
  }
  return lines.slice(lines[i] === '' ? i + 1 : i).join('\n')
}

function textOf(event: MatrixEvent) {
  if (isLocked(event)) {
    return ''
  }
  const content = event.getContent()
  const body = typeof content.body === 'string' ? content.body : ''
  return withoutQuote(body, Boolean(event.replyEventId))
}

function senderName(room: Room, event: MatrixEvent) {
  const sender = event.getSender() ?? ''
  return room.getMember(sender)?.name || event.sender?.name || sender
}

function previewOf(client: MatrixClient, room: Room, isDirect: boolean, locked: string) {
  const events = room.getLiveTimeline().getEvents()
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (!isShownMessage(event)) {
      continue
    }
    const text = isLocked(event) ? locked : textOf(event).split('\n')[0]
    const mine = event.getSender() === client.getUserId()
    return {
      text: isDirect || mine ? text : `${senderName(room, event).split(' ')[0]}: ${text}`,
      time: event.getTs()
    }
  }
  return { text: '', time: room.getLastActiveTimestamp() }
}

export interface ModelTexts {
  /** shown in the list instead of a message that cannot be read */
  locked: string
}

/** Everything the user takes part in: the chats, and the teams with their channels. */
export function listConversations(client: MatrixClient, texts: ModelTexts) {
  const peers = directPeers(client)
  const rooms = client
    .getVisibleRooms()
    .filter((room) => room.getMyMembership() === KnownMembership.Join)
  const teamOf = new Map<string, string>()
  const teams: Team[] = []
  for (const room of rooms.filter((room) => room.isSpaceRoom())) {
    teams.push({ id: room.roomId, name: room.name, channels: [] })
    for (const child of room.currentState.getStateEvents(EventType.SpaceChild)) {
      if (Array.isArray(child.getContent().via)) {
        teamOf.set(child.getStateKey() ?? '', room.roomId)
      }
    }
  }

  const chats: Conversation[] = []
  for (const room of rooms.filter((room) => !room.isSpaceRoom())) {
    const teamId = teamOf.get(room.roomId)
    const isPair =
      room.getInvitedAndJoinedMemberCount() <= 2 &&
      !room.currentState.getStateEvents(EventType.RoomName, '')
    const peerId = teamId
      ? undefined
      : (peers.get(room.roomId) ??
        room.getDMInviter() ??
        (isPair ? room.guessDMUserId() : undefined))
    const isDirect = Boolean(peerId) && peerId !== client.getUserId()
    const { text, time } = previewOf(client, room, isDirect, texts.locked)
    const conversation: Conversation = {
      id: room.roomId,
      kind: teamId ? 'channel' : isDirect ? 'direct' : 'group',
      name: room.name,
      peerId: isDirect ? peerId : undefined,
      teamId,
      memberCount: room.getInvitedAndJoinedMemberCount(),
      encrypted: room.hasEncryptionStateEvent(),
      unread: room.getUnreadNotificationCount(NotificationCountType.Total),
      mentions: room.getUnreadNotificationCount(NotificationCountType.Highlight),
      preview: text,
      lastActivity: time,
      presence: isDirect && peerId ? presenceOf(client, peerId) : undefined
    }
    const team = teams.find(({ id }) => id === teamId)
    if (team) {
      team.channels.push(conversation)
    } else {
      chats.push(conversation)
    }
  }
  chats.sort((a, b) => b.lastActivity - a.lastActivity)
  teams.sort((a, b) => a.name.localeCompare(b.name))
  teams.forEach((team) => team.channels.sort((a, b) => a.name.localeCompare(b.name)))
  return { chats, teams }
}

function reactionsOf(client: MatrixClient, room: Room, event: MatrixEvent): Reaction[] {
  const id = event.getId()
  const relations = id
    ? room.relations.getChildEventsForEvent(id, RelationType.Annotation, EventType.Reaction)
    : undefined
  return (relations?.getSortedAnnotationsByKey() ?? [])
    .filter(([, events]) => events.size > 0)
    .map(([key, events]) => ({
      key,
      count: events.size,
      mine: [...events].some((reaction) => reaction.getSender() === client.getUserId())
    }))
}

function stateOf(event: MatrixEvent): ChatMessage['state'] {
  if (isLocked(event)) {
    return 'locked'
  }
  if (event.status === EventStatus.NOT_SENT || event.status === EventStatus.CANCELLED) {
    return 'failed'
  }
  return event.status && event.status !== EventStatus.SENT ? 'sending' : 'sent'
}

function toMessage(client: MatrixClient, room: Room, event: MatrixEvent): ChatMessage {
  const content = event.getContent()
  const me = client.getUserId() ?? ''
  const mentioned: string[] = Array.isArray(content['m.mentions']?.user_ids)
    ? content['m.mentions'].user_ids
    : []
  const replied = event.replyEventId ? room.findEventById(event.replyEventId) : undefined
  const meeting = content[MEETING_FIELD] as SharedMeeting | undefined
  const files = content[FILES_FIELD] as SharedFile[] | undefined
  return {
    id: event.getId() ?? event.getTxnId() ?? '',
    type: 'message',
    senderId: event.getSender() ?? '',
    senderName: senderName(room, event),
    mine: event.getSender() === me,
    time: event.getTs(),
    text: textOf(event),
    state: stateOf(event),
    edited: Boolean(event.replacingEvent()),
    mentionsMe: mentioned.includes(me) || Boolean(content['m.mentions']?.room),
    mentioned: mentioned.map((userId) => room.getMember(userId)?.name ?? '').filter(Boolean),
    reply: replied
      ? {
          id: replied.getId() ?? '',
          senderName: senderName(room, replied),
          text: textOf(replied).split('\n')[0]
        }
      : undefined,
    reactions: reactionsOf(client, room, event),
    meeting: meeting?.roomId ? meeting : undefined,
    files: Array.isArray(files) ? files.filter((file) => file?.name && file?.url) : []
  }
}

export type MembershipChange = 'joined' | 'left'

/** The messages of a chat that are loaded, oldest first, with lines for people joining and leaving. */
export function listMessages(
  client: MatrixClient,
  room: Room,
  notice: (change: MembershipChange, name: string) => string,
  withNotices = true
) {
  const messages: ChatMessage[] = []
  const creator = room.getCreator()
  for (const event of room.getLiveTimeline().getEvents()) {
    if (isShownMessage(event)) {
      messages.push(toMessage(client, room, event))
      continue
    }
    if (!withNotices || event.getType() !== EventType.RoomMember) {
      continue
    }
    const membership = event.getContent().membership
    const before = event.getPrevContent().membership
    const userId = event.getStateKey() ?? ''
    const change =
      membership === KnownMembership.Join && before !== KnownMembership.Join
        ? 'joined'
        : membership === KnownMembership.Leave && before === KnownMembership.Join
          ? 'left'
          : undefined
    // the person who created the chat joins it first, which is no news
    if (!change || (change === 'joined' && userId === creator)) {
      continue
    }
    const name = event.getContent().displayname || event.getPrevContent().displayname || userId
    messages.push({
      id: event.getId() ?? '',
      type: 'notice',
      senderId: userId,
      senderName: name,
      mine: false,
      time: event.getTs(),
      text: notice(change, name),
      state: 'sent',
      edited: false,
      mentionsMe: false,
      mentioned: [],
      reactions: [],
      files: []
    })
  }
  return messages
}
