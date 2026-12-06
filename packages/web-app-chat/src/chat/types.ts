export type ConversationKind = 'direct' | 'group' | 'channel'
export type Presence = 'online' | 'away' | 'offline'

/** A chat with one person, a group chat or a channel of a team. */
export interface Conversation {
  id: string
  kind: ConversationKind
  name: string
  /** direct chats: the id of the other person on the chat server */
  peerId?: string
  /** channels: the team they belong to */
  teamId?: string
  memberCount: number
  encrypted: boolean
  unread: number
  mentions: number
  /** the last message, for the list */
  preview: string
  lastActivity: number
  presence?: Presence
}

/**
 * A team is a Space of OpenCloud: the members of the Space are in the team, and the Space is its
 * folder. The chat bridge keeps the teams, see chat/teams.ts.
 */
export interface Team {
  id: string
  name: string
  /** the id of the Space in OpenCloud */
  spaceId: string
  /** who can edit the Space can add channels */
  canAddChannels: boolean
  channels: Conversation[]
}

/** The account of the chat bridge on the chat server, which the teams belong to. */
export const BRIDGE_USER = 'opencloud-chat'
/** Marks the rooms of a team on the chat server, with the id of the Space. */
export const SPACE_FIELD = 'eu.opencloud.chat.space'
/** Marks the channel every team starts with. */
export const GENERAL_FIELD = 'eu.opencloud.chat.general'

export interface Reaction {
  key: string
  count: number
  mine: boolean
}

/** A meeting that was started from a chat. */
export interface SharedMeeting {
  title: string
  roomId: string
}

/** An OpenCloud file or folder that was shared in a chat as a link. */
export interface SharedFile {
  name: string
  url: string
  isFolder?: boolean
}

export interface ChatMessage {
  id: string
  /** `notice` is a line like "Mary joined" */
  type: 'message' | 'notice'
  senderId: string
  senderName: string
  mine: boolean
  time: number
  text: string
  /** `locked`: the message cannot be read in this browser (yet) */
  state: 'sent' | 'sending' | 'failed' | 'locked'
  edited: boolean
  mentionsMe: boolean
  mentioned: string[]
  reply?: { id: string; senderName: string; text: string }
  reactions: Reaction[]
  meeting?: SharedMeeting
  files: SharedFile[]
}

/** The fields the Chat app adds to messages; other Matrix apps show the plain text. */
export const MEETING_FIELD = 'eu.opencloud.chat.meeting'
export const FILES_FIELD = 'eu.opencloud.chat.files'
