import { EventType, KnownMembership, MatrixClient, Room } from 'matrix-js-sdk'
import { listConversations } from '../../../src/chat/model'
import { GENERAL_FIELD, SPACE_FIELD } from '../../../src/chat/types'

const server = 'chat.example.org'
const bridge = `@opencloud-chat:${server}`
const me = `@me:${server}`
const texts = { locked: 'Encrypted message', general: 'Allgemein' }

interface State {
  type: string
  key?: string
  sender?: string
  content: Record<string, unknown>
}

interface FakeRoom {
  id: string
  name: string
  creator?: string
  isSpace?: boolean
  members?: number
  state?: State[]
}

function stateEvent({ key = '', sender = bridge, content }: State) {
  return { getContent: () => content, getStateKey: () => key, getSender: () => sender }
}

function room({ id, name, creator = bridge, isSpace = false, members = 3, state = [] }: FakeRoom) {
  return {
    roomId: id,
    name,
    getMyMembership: () => KnownMembership.Join,
    isSpaceRoom: () => isSpace,
    getCreator: () => creator,
    getInvitedAndJoinedMemberCount: () => members,
    getDMInviter: (): string | undefined => undefined,
    guessDMUserId: () => me,
    hasEncryptionStateEvent: () => false,
    getUnreadNotificationCount: () => 0,
    getLastActiveTimestamp: () => 0,
    getLiveTimeline: () => ({ getEvents: (): unknown[] => [] }),
    currentState: {
      getStateEvents: (type: string, key?: string) => {
        const events = state.filter((event) => event.type === type).map(stateEvent)
        return key === undefined ? events : (events.find((e) => e.getStateKey() === key) ?? null)
      }
    }
  } as unknown as Room
}

function client(rooms: Room[]) {
  return {
    getVisibleRooms: () => rooms,
    getDomain: () => server,
    getUserId: () => me,
    getAccountData: (): unknown => undefined,
    getUser: (): unknown => null
  } as unknown as MatrixClient
}

const marker = (id = 'space-1'): State => ({ type: SPACE_FIELD, content: { id } })
const child = (roomId: string, content: Record<string, unknown> = {}, sender = bridge): State => ({
  type: EventType.SpaceChild,
  key: roomId,
  sender,
  content: { via: [server], ...content }
})
const channel = (id: string, name: string, members = 3) =>
  room({ id, name, members, state: [marker(), { type: EventType.RoomName, content: { name } }] })

describe('listConversations', () => {
  it('lists the Spaces of OpenCloud as teams, the first channel on top and under its translated name', () => {
    const team = room({
      id: '!team',
      name: 'Marketing',
      isSpace: true,
      state: [
        marker(),
        child('!b'),
        child('!a'),
        child('!g', { order: '0', [GENERAL_FIELD]: true })
      ]
    })
    const { teams, chats } = listConversations(
      client([team, channel('!b', 'Beta'), channel('!g', 'General'), channel('!a', 'Alpha')]),
      texts,
      { '!team': true }
    )
    expect(chats).toEqual([])
    expect(teams).toHaveLength(1)
    expect(teams[0]).toMatchObject({ name: 'Marketing', spaceId: 'space-1', canAddChannels: true })
    expect(teams[0].channels.map(({ name }) => name)).toEqual(['Allgemein', 'Alpha', 'Beta'])
    expect(
      teams[0].channels.every(({ kind, teamId }) => kind === 'channel' && teamId === '!team')
    ).toBe(true)
  })

  it('does not count the chat bridge as a member of a channel', () => {
    const team = room({
      id: '!team',
      name: 'Marketing',
      isSpace: true,
      state: [marker(), child('!a')]
    })
    const { teams } = listConversations(client([team, channel('!a', 'Alpha', 5)]), texts)
    expect(teams[0].channels[0].memberCount).toBe(4)
    expect(teams[0].canAddChannels).toBe(false)
  })

  it('takes only what the chat bridge made for a team', () => {
    const foreign = room({
      id: '!foreign',
      name: 'Not a team',
      creator: `@somebody:${server}`,
      isSpace: true,
      state: [marker('space-2'), child('!x', {}, `@somebody:${server}`)]
    })
    const team = room({
      id: '!team',
      name: 'Marketing',
      isSpace: true,
      state: [marker(), child('!a'), child('!sneaked', {}, `@somebody:${server}`)]
    })
    const group = room({
      id: '!sneaked',
      name: 'A group chat',
      state: [{ type: EventType.RoomName, content: { name: 'A group chat' } }]
    })
    const { teams, chats } = listConversations(
      client([foreign, team, channel('!a', 'Alpha'), group]),
      texts
    )
    expect(teams.map(({ id }) => id)).toEqual(['!team'])
    expect(teams[0].channels.map(({ id }) => id)).toEqual(['!a'])
    expect(chats.map(({ id, kind }) => [id, kind])).toEqual([['!sneaked', 'group']])
  })

  it('leaves out a channel whose team is not there', () => {
    const { teams, chats } = listConversations(client([channel('!orphan', 'Alpha')]), texts)
    expect(teams).toEqual([])
    expect(chats).toEqual([])
  })
})
