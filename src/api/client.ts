import type {
  AccountDto, AuthResponse, CompatibilityReport, ConversationDto, GatewayAuthResult, GatewayConversation,
  GatewayLikes, GatewayMatch, GatewayMessage, GatewayMyProfile, GatewayProfileCard, GatewayRead, LikeResult,
  LoginRequest, MediaUploadResult, MessageDto, MessagePage, PaymentDto, ProfileDto, ProfileUpdate, RecommendationDto,
  RegisterRequest, TarotReadingDto,
} from './contracts'

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) { super(message); this.name = 'ApiError' }
}

const SESSION_KEY = 'fate-session'
type SessionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type GatewayConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'

export interface GatewayTransport {
  request<T>(type: string, payload?: unknown): Promise<T>
  on<T = unknown>(type: string, handler: (payload: T) => void): () => void
  onConnection(listener: (state: GatewayConnectionState) => void): () => void
  getConnectionState(): GatewayConnectionState
  reset(): void
}

interface ClientOptions {
  baseUrl?: string
  wsUrl?: string
  fetch?: typeof fetch
  storage?: SessionStorage | null
  gateway?: GatewayTransport
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function localRequestId() {
  const cryptoApi = globalThis.crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  if (cryptoApi?.getRandomValues) {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
  }
  return `r-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function defaultWsUrl() {
  if (typeof window !== 'undefined' && window.location) {
    return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
  }
  return '/ws'
}

function buildWsUrl(base: string, token: string) {
  let url: URL
  if (typeof window !== 'undefined' && /^wss?:\/\//i.test(base) === false) {
    url = new URL(base, window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  } else {
    url = new URL(base)
  }
  url.searchParams.set('access_token', token)
  return url.toString()
}

// One authenticated WebSocket per tab. Commands use requestId and events are
// dispatched by their server-side type (chat.message.sent, matching.created...).
class GatewayClient implements GatewayTransport {
  private socket: WebSocket | null = null
  private connecting: Promise<void> | null = null
  private pending = new Map<string, PendingRequest>()
  private listeners = new Map<string, Set<(payload: unknown) => void>>()
  private connectionListeners = new Set<(state: GatewayConnectionState) => void>()
  private state: GatewayConnectionState = 'disconnected'
  private retries = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private closedByClient = false

  constructor(private readonly url: string, private readonly getToken: () => Promise<string>) {}

  getConnectionState() { return this.state }

  private setState(state: GatewayConnectionState) {
    if (this.state === state) return
    this.state = state
    this.connectionListeners.forEach((listener) => listener(state))
  }

  private rejectPending(message: string) {
    for (const [id, item] of this.pending) {
      clearTimeout(item.timer)
      item.reject(new ApiError(message, 0))
      this.pending.delete(id)
    }
  }

  private scheduleReconnect() {
    if (this.closedByClient || this.reconnectTimer) return
    this.retries++
    this.setState('reconnecting')
    const delay = Math.min(8000, 500 * 2 ** Math.min(this.retries, 4))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect().catch(() => undefined)
    }, delay)
  }

  private handleMessage(event: MessageEvent) {
    let frame: { type?: string; requestId?: string; payload?: unknown; status?: number; detail?: string }
    try { frame = JSON.parse(String(event.data)) } catch { return }
    if (frame.requestId) {
      const item = this.pending.get(frame.requestId)
      if (!item) return
      this.pending.delete(frame.requestId)
      clearTimeout(item.timer)
      if (frame.type === 'error') item.reject(new ApiError(frame.detail || `Ошибка сервера (${frame.status ?? 500}).`, frame.status ?? 500))
      else item.resolve(frame.payload)
      return
    }
    if (frame.type) this.listeners.get(frame.type)?.forEach((listener) => listener(frame.payload))
  }

  connect(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve()
    if (this.connecting) return this.connecting
    this.closedByClient = false
    if (this.state === 'disconnected') this.setState('connecting')
    this.connecting = (async () => {
      let token: string
      try { token = await this.getToken() }
      catch (error) {
        this.setState('disconnected')
        throw error
      }
      await new Promise<void>((resolve, reject) => {
        let settled = false
        let socket: WebSocket
        try { socket = new WebSocket(buildWsUrl(this.url, token)) }
        catch {
          reject(new ApiError('Не удалось подключиться к серверу.', 0))
          return
        }
        this.socket = socket
        socket.addEventListener('open', () => {
          if (this.socket !== socket) return
          settled = true
          this.retries = 0
          this.setState('connected')
          resolve()
        })
        socket.addEventListener('message', (event) => {
          if (this.socket === socket) this.handleMessage(event)
        })
        socket.addEventListener('error', () => {
          if (this.socket !== socket) return
          if (!settled) {
            settled = true
            reject(new ApiError('Не удалось подключиться к серверу.', 0))
          }
        })
        socket.addEventListener('close', () => {
          if (this.socket !== socket) return
          this.socket = null
          if (!settled) {
            settled = true
            reject(new ApiError('Соединение с сервером закрыто. Войдите снова.', 401))
          }
          this.rejectPending('Связь с сервером потеряна. Повторите попытку.')
          if (!this.closedByClient) this.scheduleReconnect()
          else this.setState('disconnected')
        })
      })
    })().finally(() => { this.connecting = null })
    return this.connecting
  }

  async request<T>(type: string, payload?: unknown): Promise<T> {
    await this.connect()
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new ApiError('Нет соединения с сервером.', 0)
    const requestId = localRequestId()
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new ApiError('Сервер не ответил вовремя. Повторите попытку.', 0))
      }, 20_000)
      this.pending.set(requestId, { resolve: resolve as (value: unknown) => void, reject, timer })
      try {
        socket.send(JSON.stringify({ type, requestId, payload: payload ?? {} }))
      } catch {
        clearTimeout(timer)
        this.pending.delete(requestId)
        reject(new ApiError('Не удалось отправить запрос. Повторите попытку.', 0))
      }
    })
  }

  on<T = unknown>(type: string, handler: (payload: T) => void) {
    let set = this.listeners.get(type)
    if (!set) this.listeners.set(type, set = new Set())
    const wrapped = handler as (payload: unknown) => void
    set.add(wrapped)
    return () => { set!.delete(wrapped) }
  }

  onConnection(listener: (state: GatewayConnectionState) => void) {
    this.connectionListeners.add(listener)
    return () => { this.connectionListeners.delete(listener) }
  }

  reset() {
    this.closedByClient = true
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
    this.retries = 0
    const socket = this.socket
    this.socket = null
    this.rejectPending('Сеанс изменился. Повторите действие.')
    if (socket) { try { socket.close() } catch { /* already closed */ } }
    this.setState('disconnected')
  }
}

function mapAuth(result: GatewayAuthResult): AuthResponse {
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    accessTokenExpiresAt: result.expiresAt,
    user: {
      id: result.user.id,
      username: result.user.username,
      email: result.user.email ?? '',
      displayName: result.user.username,
      avatarUrl: null,
      lastSeenAt: null,
      natalChart: result.user.natalChart ?? null,
    },
  }
}

export function mapProfileCard(card: GatewayProfileCard): ProfileDto {
  return {
    id: card.id,
    username: card.username,
    displayName: card.displayName || card.username || null,
    avatarUrl: card.avatarUrl ?? null,
    lastSeenAt: null,
    age: card.age ?? null,
    birthDate: null,
    city: card.city ?? '',
    bio: card.bio ?? '',
    interests: card.interests ?? [],
    sign: card.sign ?? null,
    photos: card.photos ?? [],
    goals: card.goals ?? [],
    gender: card.gender ?? null,
  }
}

function mapMyProfile(my: GatewayMyProfile): ProfileDto {
  return {
    ...mapProfileCard(my.card),
    birthDate: my.birthDate ?? null,
    visible: my.visible ?? false,
    onboardingCompleted: my.onboardingCompleted ?? true,
    missingFields: my.missingFields ?? [],
  }
}

export function mapGatewayMessage(raw: GatewayMessage): MessageDto {
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    senderId: raw.senderId,
    seq: raw.sequence,
    body: raw.body ?? '',
    type: 0,
    replyToId: null,
    createdAt: raw.createdAt,
    editedAt: null,
    deletedAt: null,
  }
}

export class ApiClient {
  readonly baseUrl: string
  get supportsPayments() { return false }
  private readonly transport: typeof fetch
  private readonly storage: SessionStorage | null
  private readonly wsUrl: string
  private gateway: GatewayTransport | null
  private session: AuthResponse | null = null
  private revision = 0
  private identityRevision = 0
  private refreshing: Promise<string> | null = null
  private listeners = new Set<() => void>()

  constructor(options: ClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '/api').replace(/\/$/, '')
    this.wsUrl = options.wsUrl ?? defaultWsUrl()
    this.transport = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.gateway = options.gateway ?? null
    try { this.storage = options.storage === undefined ? globalThis.sessionStorage ?? null : options.storage }
    catch { this.storage = null }
    try {
      const value = JSON.parse(this.storage?.getItem(SESSION_KEY) ?? 'null') as AuthResponse | null
      if (value?.accessToken && value.refreshToken && value.user?.id && value.accessTokenExpiresAt) this.session = value
    } catch { /* An unavailable or damaged browser session must not crash startup. */ }
  }

  getSession() { return this.session }
  setSession(value: AuthResponse | null, tokenRotation = false) {
    this.revision++
    if (!tokenRotation) this.identityRevision++
    this.session = value
    try {
      if (value) this.storage?.setItem(SESSION_KEY, JSON.stringify(value))
      else this.storage?.removeItem(SESSION_KEY)
    } catch { /* The current tab can continue with an in-memory session. */ }
    if (!tokenRotation) this.gateway?.reset()
    this.listeners.forEach((listener) => listener())
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  private getGateway(): GatewayTransport {
    if (!this.gateway) {
      this.gateway = new GatewayClient(this.wsUrl, () => this.getAccessToken())
    }
    return this.gateway
  }

  gatewayRequest<T>(type: string, payload?: unknown): Promise<T> {
    return this.getGateway().request<T>(type, payload)
  }

  onGatewayEvent<T = unknown>(type: string, handler: (payload: T) => void) {
    return this.getGateway().on(type, handler)
  }

  onConnection(listener: (state: GatewayConnectionState) => void) {
    return this.getGateway().onConnection(listener)
  }

  connectionState() {
    return this.gateway?.getConnectionState() ?? 'disconnected'
  }

  private async refresh(): Promise<string> {
    if (this.refreshing) return this.refreshing
    const previous = this.session
    const revision = this.revision
    if (!previous) throw new ApiError('Войдите в аккаунт.', 401)
    const operation = (async () => {
      try {
        const result = await this.request<GatewayAuthResult>('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: previous.refreshToken }) }, false)
        if (this.revision !== revision) throw new ApiError('Сеанс изменился. Повторите вход.', 401)
        const mapped = mapAuth(result)
        this.setSession(mapped, true)
        return mapped.accessToken
      } catch (error) {
        if (this.revision === revision && error instanceof ApiError && [401, 403].includes(error.status)) this.setSession(null)
        throw error
      }
    })()
    this.refreshing = operation
    try { return await operation } finally { if (this.refreshing === operation) this.refreshing = null }
  }

  async getAccessToken(): Promise<string> {
    const session = this.session
    if (!session) throw new ApiError('Войдите в аккаунт.', 401)
    if (new Date(session.accessTokenExpiresAt).getTime() - Date.now() < 30_000) return this.refresh()
    return session.accessToken
  }

  async request<T>(path: string, options: RequestInit = {}, authorized = true): Promise<T> {
    const identity = this.identityRevision
    const checkIdentity = () => { if (authorized && identity !== this.identityRevision) throw new ApiError('Аккаунт изменился. Повторите действие.', 401) }
    const send = async (token?: string) => {
      const headers = new Headers(options.headers)
      headers.set('Accept', 'application/json')
      if (options.body != null && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')
      if (token) headers.set('Authorization', `Bearer ${token}`)
      try { return await this.transport(this.baseUrl + path, { ...options, headers, cache: 'no-store' }) }
      catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        throw new ApiError('Не удалось связаться с сервером. Проверьте подключение и повторите попытку.', 0)
      }
    }
    const revision = this.revision
    const initialToken = authorized ? await this.getAccessToken() : undefined
    checkIdentity()
    let response = await send(initialToken)
    checkIdentity()
    if (authorized && response.status === 401) {
      if (!this.session) throw new ApiError('Сеанс завершён. Войдите снова.', 401)
      // Another simultaneous request may already have rotated this session's token.
      const token = this.revision === revision ? await this.refresh() : await this.getAccessToken()
      checkIdentity()
      response = await send(token)
      checkIdentity()
      if (response.status === 401) this.setSession(null)
    }
    const text = await response.text()
    checkIdentity()
    let data: unknown = null
    try { data = text ? JSON.parse(text) : null } catch {
      throw new ApiError('Сервер вернул неожиданный ответ. Проверьте адрес API и настройки прокси.', response.status)
    }
    if (!response.ok) {
      const problem = data as { error?: string; detail?: string; title?: string; errors?: Record<string, string[]> } | null
      const details = problem?.errors ? Object.values(problem.errors).flat().join(' ') : null
      throw new ApiError(details || problem?.detail || problem?.error || problem?.title || `Ошибка сервера (${response.status}).`, response.status)
    }
    return data as T
  }

  async login(body: LoginRequest) {
    const result = await this.request<GatewayAuthResult>('/auth/login', { method: 'POST', body: JSON.stringify(body) }, false)
    const mapped = mapAuth(result)
    this.setSession(mapped)
    return mapped
  }

  async register(body: RegisterRequest) {
    const payload = {
      username: body.username,
      password: body.password,
      email: body.email.trim(),
      birthDate: body.birthDate || null,
      birthTime: body.birthTime || null,
      birthCity: body.birthCity || null,
    }
    const result = await this.request<GatewayAuthResult>('/auth/register', { method: 'POST', body: JSON.stringify(payload) }, false)
    const mapped = mapAuth(result)
    this.setSession(mapped)
    if (body.displayName?.trim()) {
      try { await this.updateMe({ displayName: body.displayName.trim() } as ProfileUpdate) }
      catch { /* display name can be changed later in the profile editor */ }
    }
    return mapped
  }

  async logout() {
    const refreshToken = this.session?.refreshToken
    this.setSession(null)
    if (!refreshToken) return
    try { await this.request('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }, false) }
    catch { /* local session is already cleared */ }
  }

  async getMe() {
    const my = await this.gatewayRequest<GatewayMyProfile>('profiles.me', {})
    return mapMyProfile(my)
  }

  async updateMe(body: Partial<ProfileUpdate> & { visible?: boolean }) {
    const my = await this.gatewayRequest<GatewayMyProfile>('profiles.update', body)
    return mapMyProfile(my)
  }

  async profiles(signal?: AbortSignal, limit = 100, offset = 0) {
    signal?.throwIfAborted()
    const cards = await this.gatewayRequest<GatewayProfileCard[]>('matching.feed', { limit, offset })
    signal?.throwIfAborted()
    return (cards ?? []).map(mapProfileCard)
  }

  async profile(id: string) {
    const card = await this.gatewayRequest<GatewayProfileCard>('profiles.get', { peerId: id })
    return mapProfileCard(card)
  }

  async likes(_signal?: AbortSignal) {
    const dto = await this.gatewayRequest<GatewayLikes>('matching.likes', {})
    return { likedUserIds: dto?.likedUserIds ?? [], incomingUserIds: dto?.incomingUserIds ?? [] }
  }

  async like(id: string): Promise<LikeResult> {
    const result = await this.gatewayRequest<{ targetUserId?: string; isMatch?: boolean; conversationId?: string | null }>('matching.like', { peerId: id })
    return { targetUserId: result?.targetUserId ?? id, isMatch: Boolean(result?.isMatch), conversationId: result?.conversationId ?? null }
  }

  async pass(id: string) {
    await this.gatewayRequest('matching.pass', { peerId: id })
  }

  async conversations(): Promise<ConversationDto[]> {
    const me = this.session?.user.id
    if (!me) throw new ApiError('Войдите в аккаунт.', 401)
    const list = await this.gatewayRequest<GatewayConversation[]>('chat.list', {})
    if (!list?.length) return []
    let matches: GatewayMatch[] = []
    try { matches = await this.gatewayRequest<GatewayMatch[]>('matching.list', {}) } catch { /* social can be disabled */ }
    const result = await Promise.all(list.map(async (conversation): Promise<ConversationDto> => {
      const peerId = conversation.userA === me ? conversation.userB : conversation.userA
      const match = matches.find((item) => item.peerId === peerId)
      let card: GatewayProfileCard | null = null
      try { card = await this.gatewayRequest<GatewayProfileCard>('profiles.get', { peerId }) } catch { /* hidden profile */ }
      const peer: AccountDto = {
        id: peerId,
        username: card?.username ?? '',
        email: '',
        displayName: card?.displayName || match?.displayName || 'Собеседник',
        avatarUrl: card?.avatarUrl ?? null,
        lastSeenAt: null,
      }
      let last: GatewayMessage | null = null
      try {
        const latest = await this.gatewayRequest<GatewayMessage[]>('chat.history', { conversationId: conversation.id, limit: 1 })
        last = latest?.[0] ?? null
      } catch { /* empty conversation */ }
      let unreadCount = 0
      if (last && last.senderId !== me) {
        try {
          const reads = await this.gatewayRequest<GatewayRead[]>('chat.reads', { conversationId: conversation.id })
          const ownRead = reads?.find((item) => item.userId === me)?.sequence ?? 0
          if (last.sequence > ownRead) {
            const unseen = await this.gatewayRequest<GatewayMessage[]>('chat.history', { conversationId: conversation.id, after: ownRead, limit: 100 })
            unreadCount = (unseen ?? []).filter((item) => item.senderId !== me).length
          }
        } catch { /* unread count is best-effort */ }
      }
      return {
        id: conversation.id,
        peer,
        lastMessageBody: last?.body ?? null,
        lastMessageAt: last?.createdAt ?? null,
        lastMessageSenderId: last?.senderId ?? null,
        lastSeq: conversation.sequence,
        unreadCount,
      }
    }))
    return result.sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') || b.id.localeCompare(a.id))
  }

  async createConversation(peerId: string): Promise<ConversationDto> {
    const conversation = await this.gatewayRequest<GatewayConversation>('chat.create', { peerId })
    return {
      id: conversation.id,
      peer: { id: peerId, username: '', email: '', displayName: null, avatarUrl: null, lastSeenAt: null },
      lastMessageBody: null,
      lastMessageAt: null,
      lastMessageSenderId: null,
      lastSeq: conversation.sequence ?? 0,
      unreadCount: 0,
    }
  }

  async messages(id: string, before?: number): Promise<MessagePage> {
    const payload: Record<string, unknown> = { conversationId: id, limit: 50 }
    if (before != null) payload.before = before
    const raw = await this.gatewayRequest<GatewayMessage[]>('chat.history', payload)
    const descending = (raw ?? []).map(mapGatewayMessage)
    const items = [...descending].reverse()
    const hasMore = descending.length === 50
    return { items, nextCursor: hasMore ? items[0]?.seq ?? null : null, hasMore }
  }

  async reads(id: string) {
    return (await this.gatewayRequest<GatewayRead[]>('chat.reads', { conversationId: id })) ?? []
  }

  async sendMessage(id: string, body: string, clientMessageId: string): Promise<MessageDto> {
    const raw = await this.gatewayRequest<GatewayMessage>('chat.send', { conversationId: id, clientMessageId, body })
    return mapGatewayMessage(raw)
  }

  async markRead(id: string, seq: number) {
    await this.gatewayRequest('chat.read', { conversationId: id, sequence: seq })
    return true
  }

  async tarotDraw(conversationId: string, question?: string) {
    return this.gatewayRequest<TarotReadingDto>('tarot.draw', { conversationId, question: question?.trim() || null })
  }

  async compatibility(peerId: string) {
    return this.gatewayRequest<CompatibilityReport>('compatibility.peer', { peerId })
  }

  recommendations(_signal?: AbortSignal) {
    return this.gatewayRequest<RecommendationDto[]>('recommendations.daily', {})
  }

  async uploadMedia(file: File): Promise<MediaUploadResult> {
    const form = new FormData()
    form.append('file', file, file.name)
    return this.request<MediaUploadResult>('/media/upload', { method: 'POST', body: form })
  }

  async payments(): Promise<PaymentDto[]> { return [] }

  async createPayment(): Promise<PaymentDto> {
    throw new ApiError('Онлайн-оплата пока недоступна.', 501)
  }
}
