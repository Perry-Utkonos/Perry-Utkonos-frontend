export interface PlanetPositionDto {
  body: string
  longitude: number
  sign: string
  retrograde: boolean
}

export interface NatalChartDto {
  sunSign: string
  moonSign: string | null
  ascendantSign: string | null
  planets: PlanetPositionDto[]
  birthUtc: string
  approximate: boolean
}

export interface AccountDto {
  id: string
  username: string
  email: string
  displayName: string | null
  avatarUrl: string | null
  lastSeenAt: string | null
  natalChart?: NatalChartDto | null
}

export interface ProfileDto {
  id: string
  username: string
  displayName: string | null
  avatarUrl: string | null
  lastSeenAt: string | null
  age: number | null
  birthDate: string | null
  city: string
  bio: string
  interests: string[]
  sign: string | null
  photos: string[]
  goals: string[]
  gender: string | null
  visible?: boolean
  onboardingCompleted?: boolean
  missingFields?: string[]
}

export type ProfileUpdate = Omit<ProfileDto, 'id' | 'username' | 'lastSeenAt' | 'age'>
export interface RegisterRequest { username: string; password: string; email: string; displayName?: string; birthDate?: string | null; birthTime?: string | null; birthCity?: string | null }
export interface LoginRequest { username: string; password: string }
export interface AuthResponse { accessToken: string; refreshToken: string; accessTokenExpiresAt: string; user: AccountDto }
export interface LikeResult { targetUserId: string; isMatch: boolean; conversationId: string | null }
export interface LikesDto { likedUserIds: string[]; incomingUserIds: string[] }
export interface ConversationDto {
  id: string
  peer: AccountDto
  lastMessageBody: string | null
  lastMessageAt: string | null
  lastMessageSenderId: string | null
  lastSeq: number
  unreadCount: number
}
export interface MessageDto {
  id: string
  conversationId: string
  senderId: string
  seq: number
  body: string | null
  type: number
  replyToId: string | null
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
}
export interface MessagePage { items: MessageDto[]; nextCursor: number | null; hasMore: boolean }
export interface RecommendationDto { id: string; targetUserId: string; score: number; reason: string; createdAt: string }
export interface PaymentDto { id: string; userId: string; amount: number; currency: string; purpose: string; status: string; createdAt: string; completedAt: string | null }

// ---- Perry.Api WebSocket gateway contracts ----

export interface GatewayUser {
  id: string
  username: string
  email?: string | null
  zodiacSign: string
  alias?: string
  natalChart?: NatalChartDto | null
}

export interface GatewayAuthResult {
  accessToken: string
  expiresAt: string
  refreshToken: string
  refreshExpiresAt: string
  user: GatewayUser
}

export interface GatewayProfileCard {
  id: string
  username: string
  displayName: string
  bio: string
  city: string
  photos: string[]
  avatarUrl: string | null
  interests: string[]
  goals: string[]
  sign: string | null
  gender: string | null
  age: number | null
}

export interface GatewayMyProfile {
  card: GatewayProfileCard
  visible: boolean
  birthDate: string | null
  birthTime: string | null
  birthCity: string | null
  onboardingCompleted?: boolean
  missingFields?: string[]
}

export interface GatewayConversation {
  id: string
  userA: string
  userB: string
  sequence: number
  createdAt: string
}

export interface GatewayMessage {
  id: string
  conversationId: string
  senderId: string
  clientMessageId: string
  sequence: number
  body: string
  createdAt: string
}

export interface GatewayRead {
  conversationId: string
  userId: string
  sequence: number
}

export interface GatewayMatch {
  matchId: string
  peerId: string
  matchedAt: string
  displayName: string
}

export interface GatewayLikes {
  likedUserIds: string[]
  incomingUserIds: string[]
  blockedUserIds: string[]
  passedUserIds: string[]
  savedNames: Record<string, string>
}

export interface GatewayProfileUpdate {
  displayName?: string
  bio?: string
  city?: string
  photos?: string[]
  visible?: boolean
  interests?: string[]
  goals?: string[]
  avatarUrl?: string | null
  sign?: string | null
  gender?: string | null
  birthDate?: string | null
  birthTime?: string | null
  birthCity?: string | null
}

export interface TarotCardDto {
  userId: string
  name: string
  reversed: boolean
  profileSummary: string
}

export interface TarotReadingDto {
  readingId: string
  conversationId: string
  cards: TarotCardDto[]
  interpretation: string
  generatedByAi: boolean
  createdAt: string
}

export interface CompatibilityInputSummary {
  a: { birth_date: string; birth_time: string | null; place: unknown | null; name: string | null }
  b: { birth_date: string; birth_time: string | null; place: unknown | null; name: string | null }
  completeness: string
}

export interface CompatibilityFlag {
  severity: string
  code: string
  text: string
  module?: string | null
}

export interface CompatibilityModuleDto {
  id: string
  score: number
  weight_base: number
  weight_active: number
  confidence: number
  summary: string
  details: Record<string, unknown>
  flags: CompatibilityFlag[]
  asymmetry: unknown | null
}

export interface CompatibilityReport {
  version: string
  input_summary: CompatibilityInputSummary
  result: {
    overall: number
    band: string
    confidence_astro: number
    spheres: { attraction: number; emotions: number; household: number; growth: number }
    modules: CompatibilityModuleDto[]
    flags: CompatibilityFlag[]
    highlights: { module: string; text: string }[]
    asymmetry: unknown
    disclaimer: string
  }
}

export interface MediaUploadResult {
  url: string
  size: number
  contentType: string
}

export interface GatewayEventMap {
  'chat.message.sent': { eventId: string; message: GatewayMessage }
  'matching.created': { matchId: string; peerId: string; conversationId: string }
  'matching.ended': { matchId: string; peerId: string }
}
