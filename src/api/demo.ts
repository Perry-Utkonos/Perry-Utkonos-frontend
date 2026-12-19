import { ApiClient, ApiError, type GatewayConnectionState } from './client'
import type {
  AuthResponse, CompatibilityReport, ConversationDto, GatewayLikes, GatewayMessage, GatewayMyProfile,
  GatewayProfileCard, GatewayProfileUpdate, MediaUploadResult, MessageDto, PaymentDto, ProfileDto, TarotReadingDto,
} from './contracts'
import { me, users } from '../data/users'
import { chatPreviews, initialMessages } from '../data/chats'
import type { User } from '../types'

function profileFor(user: User): ProfileDto {
  const birth = new Date()
  birth.setUTCFullYear(birth.getUTCFullYear() - (user.age ?? 27))
  return {
    id: user.id, username: user.id, displayName: user.name, avatarUrl: user.photos[0] ?? null,
    lastSeenAt: null, age: user.age, birthDate: birth.toISOString().slice(0, 10),
    city: user.city, bio: user.bio, interests: [...user.interests], sign: user.sign,
    photos: [...user.photos], goals: [...user.goals], gender: null,
  }
}

function cardOf(profile: ProfileDto): GatewayProfileCard {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName ?? profile.username,
    bio: profile.bio, city: profile.city, photos: [...profile.photos], avatarUrl: profile.avatarUrl,
    interests: [...profile.interests], goals: [...profile.goals], sign: profile.sign,
    gender: profile.gender, age: profile.age,
  }
}

function toGatewayMessage(message: MessageDto): GatewayMessage {
  return {
    id: message.id, conversationId: message.conversationId, senderId: message.senderId,
    clientMessageId: message.id, sequence: message.seq, body: message.body ?? '', createdAt: message.createdAt,
  }
}

// This client never reads a real session or makes network requests.
// Reloading the page restores all demo fixtures.
export class LocalDemoClient extends ApiClient {
  override get supportsPayments() { return true }
  private ownProfile = profileFor(me)
  private profilesById = new Map(users.map((user) => [user.id, profileFor(user)]))
  private liked = new Set<string>()
  private conversationList: ConversationDto[] = []
  private history: Record<string, MessageDto[]> = {}
  private readPositions: Record<string, number> = {}
  private paymentList: PaymentDto[] = []

  constructor() {
    super({ storage: null, fetch: async () => { throw new Error('Demo network access is disabled') } })
    for (const preview of chatPreviews) {
      const conversation = this.openConversation(preview.userId)
      const messages = (initialMessages[preview.userId] ?? []).map((item, index): MessageDto => ({
        id: `demo-${preview.userId}-${item.id}`, conversationId: conversation.id,
        senderId: item.fromMe ? me.id : preview.userId, seq: index + 1, body: item.text, type: 0,
        replyToId: null, createdAt: new Date(Date.now() - (10 - index) * 60_000).toISOString(),
        editedAt: null, deletedAt: null,
      }))
      this.history[conversation.id] = messages
      this.updatePreview(conversation, messages[messages.length - 1])
      this.readPositions[conversation.id] = preview.unread > 0 ? 0 : (messages[messages.length - 1]?.seq ?? 0)
      conversation.unreadCount = preview.unread
    }
    this.enter()
  }

  enter() {
    const session: AuthResponse = {
      accessToken: 'local-demo', refreshToken: 'local-demo',
      accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
      user: { ...this.ownProfile, email: 'demo@example.test' },
    }
    this.setSession(session)
  }

  override connectionState() { return 'connected' as const }
  override onConnection(_listener: (state: GatewayConnectionState) => void) { return () => undefined }
  override onGatewayEvent<T = unknown>(_type: string, _handler: (payload: T) => void) { return () => undefined }

  override async uploadMedia(file: File): Promise<MediaUploadResult> {
    const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : `data:${file.type || 'image/png'};base64,`
    return { url, size: file.size, contentType: file.type || 'image/png' }
  }

  private peer(id: string) {
    const profile = this.profilesById.get(id)
    if (!profile) throw new ApiError('Тестовая анкета не найдена.', 404)
    return profile
  }

  private myProfile(): GatewayMyProfile {
    return {
      card: cardOf(this.ownProfile), visible: true,
      birthDate: this.ownProfile.birthDate, birthTime: null, birthCity: null,
    }
  }

  private openConversation(peerId: string) {
    const existing = this.conversationList.find((item) => item.peer.id === peerId)
    if (existing) return existing
    const conversation: ConversationDto = {
      id: `demo-${peerId}`, peer: { ...this.peer(peerId), email: `${peerId}@example.test` },
      lastMessageBody: null, lastMessageAt: null, lastMessageSenderId: null, lastSeq: 0, unreadCount: 0,
    }
    this.conversationList.push(conversation)
    this.history[conversation.id] = []
    this.readPositions[conversation.id] = 0
    return conversation
  }

  private conversation(id: string) {
    const conversation = this.conversationList.find((item) => item.id === id)
    if (!conversation) throw new ApiError('Тестовый диалог не найден.', 404)
    return conversation
  }

  private updatePreview(conversation: ConversationDto, message?: MessageDto) {
    if (!message) return
    Object.assign(conversation, { lastMessageBody: message.body, lastMessageAt: message.createdAt, lastMessageSenderId: message.senderId, lastSeq: message.seq })
  }

  override async gatewayRequest<T>(type: string, rawPayload?: unknown): Promise<T> {
    if (!this.getSession()) throw new ApiError('Тестовый сеанс завершён.', 401)
    const payload = (rawPayload ?? {}) as Record<string, any>
    const ok = (value: unknown) => structuredClone(value) as T
    switch (type) {
      case 'profiles.me':
        return ok(this.myProfile())
      case 'profiles.update': {
        const update = payload as GatewayProfileUpdate
        if (update.birthDate !== undefined) this.ownProfile.birthDate = update.birthDate
        if (update.displayName !== undefined) this.ownProfile.displayName = update.displayName
        if (update.bio !== undefined) this.ownProfile.bio = update.bio
        if (update.city !== undefined) this.ownProfile.city = update.city
        if (update.photos !== undefined) this.ownProfile.photos = [...update.photos]
        if (update.avatarUrl !== undefined) this.ownProfile.avatarUrl = update.avatarUrl
        if (update.interests !== undefined) this.ownProfile.interests = [...update.interests]
        if (update.goals !== undefined) this.ownProfile.goals = [...update.goals]
        if (update.sign !== undefined) this.ownProfile.sign = update.sign
        if (update.gender !== undefined) this.ownProfile.gender = update.gender
        const birth = this.ownProfile.birthDate ? new Date(this.ownProfile.birthDate) : null
        const today = new Date()
        let age = birth ? today.getUTCFullYear() - birth.getUTCFullYear() : null
        if (birth && age !== null && (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate()))) age--
        this.ownProfile.age = age
        return ok(this.myProfile())
      }
      case 'profiles.get':
        return ok(cardOf(this.peer(payload.peerId)))
      case 'matching.feed': {
        const offset = Number(payload.offset ?? 0)
        const limit = Number(payload.limit ?? 100)
        return ok([...this.profilesById.values()].slice(offset, offset + limit).map(cardOf))
      }
      case 'matching.likes': {
        const likes: GatewayLikes = { likedUserIds: [...this.liked], incomingUserIds: users.map((user) => user.id), blockedUserIds: [], passedUserIds: [], savedNames: {} }
        return ok(likes)
      }
      case 'matching.like': {
        const conversation = this.openConversation(payload.peerId)
        this.liked.add(payload.peerId)
        return ok({ targetUserId: payload.peerId, isMatch: true, matchId: `demo-match-${payload.peerId}`, conversationId: conversation.id })
      }
      case 'matching.pass':
        return ok(null)
      case 'matching.list':
        return ok(this.conversationList.map((conversation) => ({
          matchId: `demo-match-${conversation.peer.id}`, peerId: conversation.peer.id,
          matchedAt: conversation.lastMessageAt ?? new Date().toISOString(), displayName: conversation.peer.displayName ?? '',
        })))
      case 'chat.list':
        return ok(this.conversationList.map((conversation) => ({
          id: conversation.id, userA: me.id, userB: conversation.peer.id, sequence: conversation.lastSeq,
          createdAt: conversation.lastMessageAt ?? new Date().toISOString(),
        })))
      case 'chat.create': {
        const conversation = this.openConversation(payload.peerId)
        return ok({ id: conversation.id, userA: me.id, userB: conversation.peer.id, sequence: conversation.lastSeq, createdAt: new Date().toISOString() })
      }
      case 'chat.history': {
        this.conversation(payload.conversationId)
        const limit = Number(payload.limit ?? 50)
        let all = (this.history[payload.conversationId] ?? []).slice()
        if (payload.before != null) all = all.filter((item) => item.seq < payload.before)
        if (payload.after != null) all = all.filter((item) => item.seq > payload.after).slice(0, limit)
        else all = all.sort((a, b) => b.seq - a.seq).slice(0, limit)
        return ok(all.map(toGatewayMessage))
      }
      case 'chat.reads':
        return ok([{ conversationId: payload.conversationId, userId: me.id, sequence: this.readPositions[payload.conversationId] ?? 0 }])
      case 'chat.read': {
        const conversation = this.conversation(payload.conversationId)
        this.readPositions[conversation.id] = Math.max(this.readPositions[conversation.id] ?? 0, payload.sequence)
        if (payload.sequence >= conversation.lastSeq) conversation.unreadCount = 0
        return ok(null)
      }
      case 'chat.send': {
        const conversation = this.conversation(payload.conversationId)
        const existing = this.history[conversation.id].find((item) => item.id === payload.clientMessageId)
        if (existing) return ok(toGatewayMessage(existing))
        const message: MessageDto = {
          id: payload.clientMessageId, conversationId: conversation.id, senderId: me.id, seq: conversation.lastSeq + 1,
          body: payload.body, type: 0, replyToId: null, createdAt: new Date().toISOString(), editedAt: null, deletedAt: null,
        }
        this.history[conversation.id].push(message)
        this.updatePreview(conversation, message)
        return ok(toGatewayMessage(message))
      }
      case 'tarot.draw': {
        const conversation = this.conversation(payload.conversationId)
        const cardA = { userId: me.id, name: this.ownProfile.displayName ?? 'Вы', reversed: false, profileSummary: this.ownProfile.bio.slice(0, 120) || 'Анкета без подробностей' }
        const peerProfile = this.peer(conversation.peer.id)
        const cardB = { userId: conversation.peer.id, name: conversation.peer.displayName ?? 'Собеседник', reversed: true, profileSummary: peerProfile.bio.slice(0, 120) || 'Анкета без подробностей' }
        const reading: TarotReadingDto = {
          readingId: 'demo-reading-' + Date.now(), conversationId: conversation.id, cards: [cardA, cardB],
          interpretation: payload.question
            ? `На вопрос «${payload.question}» карты советуют говорить открыто и не торопить события.`
            : 'Одна карта выпала прямо, другая перевёрнута: в паре есть тема, которую стоит обсудить бережно и без спешки.',
          generatedByAi: false, createdAt: new Date().toISOString(),
        }
        return ok(reading)
      }
      case 'compatibility.peer': {
        const peer = this.peer(payload.peerId)
        const fixture = users.find((item) => item.id === peer.id)
        const score = fixture?.compatibility ?? 70
        const band = score >= 80 ? 'Высокая созвучность' : score >= 65 ? 'Хорошая совместимость' : score >= 50 ? 'Рабочая совместимость' : 'Зона роста'
        const modules = [
          { id: 'matrix', score: score + 2, summary: 'Матрица судьбы указывает на сильный общий энергетический центр пары.', flags: [] },
          { id: 'synastry', score: score - 3, summary: 'Синастрия добавляет тепла и лёгкости в общение.', flags: [] },
          { id: 'pythagoras', score: score, summary: 'Квадрат Пифагора показывает схожий ритм и взгляд на быт.', flags: [] },
          { id: 'tarot', score: score + 1, summary: 'Карта пары говорит о взаимном интересе и желании сближаться.', flags: [] },
        ].map((item) => ({ ...item, weight_base: 0.2, weight_active: 0.2, confidence: 0.8, details: {}, asymmetry: null }))
        const report: CompatibilityReport = {
          version: '1.0',
          input_summary: {
            a: { birth_date: this.ownProfile.birthDate ?? '', birth_time: null, place: null, name: this.ownProfile.displayName },
            b: { birth_date: peer.birthDate ?? '', birth_time: null, place: null, name: peer.displayName },
            completeness: 'L1',
          },
          result: {
            overall: score, band, confidence_astro: 0.45,
            spheres: {
              attraction: Math.max(0, Math.min(100, score + 4)), emotions: Math.max(0, Math.min(100, score - 2)),
              household: Math.max(0, Math.min(100, score - 5)), growth: Math.max(0, Math.min(100, score + 2)),
            },
            modules,
            flags: [{ severity: 'warning', code: 'input.incomplete', text: 'Указана только дата рождения: астрологические блоки рассчитаны приближённо.' }],
            highlights: [
              { module: 'matrix', text: modules[0].summary },
              { module: 'synastry', text: modules[1].summary },
            ],
            asymmetry: null,
            disclaimer: 'Это символическая модель для саморефлексии и разговора, а не научный прогноз и не вердикт.',
          },
        }
        return ok(report)
      }
      case 'recommendations.daily':
        return ok(users.map((user) => ({
          id: `demo-${user.id}`, targetUserId: user.id, score: user.compatibility, reason: 'Тестовый пример',
          date: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString(), peerName: user.name, peerSign: user.sign,
        })))
      default:
        throw new ApiError('Это действие недоступно в тестовом режиме.', 400)
    }
  }

  override async payments() { return structuredClone(this.paymentList) }

  override async createPayment() {
    const payment: PaymentDto = {
      id: `demo-payment-${this.paymentList.length + 1}`, userId: me.id, amount: 499, currency: 'RUB',
      purpose: 'Подробный расклад', status: 'pending', createdAt: new Date().toISOString(), completedAt: null,
    }
    this.paymentList.unshift(payment)
    return structuredClone(payment)
  }
}
