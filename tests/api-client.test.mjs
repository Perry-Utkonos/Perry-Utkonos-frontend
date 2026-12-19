import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import ts from 'typescript'

// These are contract tests of the browser client: HTTP auth calls and the
// Perry.Api WebSocket gateway commands (the gateway is injected as a fake).
const source = ts.transpileModule(fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const { ApiClient, ApiError, mapGatewayMessage } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

const account = { id: 'user-1', username: 'rodik', email: '', displayName: 'rodik', avatarUrl: null, lastSeenAt: null }
const session = (suffix = 'old', expired = false) => ({
  accessToken: `access-${suffix}`,
  refreshToken: `refresh-${suffix}`,
  accessTokenExpiresAt: new Date(Date.now() + (expired ? -60_000 : 3_600_000)).toISOString(),
  user: account,
})
const gatewayAuth = (suffix = 'login', expires = new Date(Date.now() + 3_600_000).toISOString()) => ({
  accessToken: `access-${suffix}`, refreshToken: `refresh-${suffix}`,
  expiresAt: expires, refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  user: { id: 'user-1', username: 'rodik', zodiacSign: '', natalChart: { sunSign: 'aries', moonSign: 'leo', ascendantSign: 'libra', planets: [], birthUtc: '1995-05-15T09:30:00Z', approximate: false } },
})
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const memoryStorage = () => {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
}
const fakeGateway = (handler = () => null) => {
  const calls = []
  const listeners = new Map()
  return {
    calls,
    listeners,
    request: async (type, payload) => { calls.push({ type, payload }); return handler(type, payload) },
    on: (type, handler) => { listeners.set(type, handler); return () => listeners.delete(type) },
    onConnection: () => () => undefined,
    getConnectionState: () => 'connected',
    reset() {},
  }
}

test('login uses the new HTTP contract and maps expiresAt/user fields', async (t) => {
  const requests = []
  const authPayload = gatewayAuth('login')
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    requests.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(authPayload))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const client = new ApiClient({ baseUrl: `http://127.0.0.1:${server.address().port}/api/`, storage: null, gateway: fakeGateway() })
  let notifications = 0
  const unsubscribe = client.subscribe(() => notifications++)
  const result = await client.login({ username: 'rodik', password: 'test-password' })
  assert.equal(requests[0].url, '/api/auth/login')
  assert.deepEqual(requests[0].body, { username: 'rodik', password: 'test-password' })
  assert.equal(result.accessToken, 'access-login')
  assert.equal(result.accessTokenExpiresAt, authPayload.expiresAt)
  assert.equal(result.user.id, 'user-1')
  assert.equal(result.user.username, 'rodik')
  assert.equal(result.user.natalChart?.sunSign, 'aries')
  assert.equal(notifications, 1)
  unsubscribe()
  client.setSession(null)
  assert.equal(notifications, 1)
})

test('register sends username/password/birthDate and maps the backend auth payload', async () => {
  const requests = []
  const gateway = fakeGateway((type) => type === 'profiles.update' ? myProfile() : null)
  const client = new ApiClient({ storage: null, gateway, fetch: async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) })
    return json(gatewayAuth('new'))
  } })
  const result = await client.register({ username: 'new_user', password: 'password123', email: 'anna@example.test', displayName: 'Анна', birthDate: '2000-09-10', birthTime: '12:30', birthCity: 'Москва' })
  assert.equal(requests[0].url, '/api/auth/register')
  assert.deepEqual(requests[0].body, { username: 'new_user', password: 'password123', email: 'anna@example.test', birthDate: '2000-09-10', birthTime: '12:30', birthCity: 'Москва' })
  assert.equal(result.accessToken, 'access-new')
  assert.deepEqual(gateway.calls[0], { type: 'profiles.update', payload: { displayName: 'Анна' } })
})

test('media upload sends multipart file and returns image URL', async () => {
  let captured = null
  const client = new ApiClient({
    storage: null,
    gateway: fakeGateway(),
    fetch: async (url, options) => {
      captured = { url, options }
      return json({ url: '/images/test.png', size: 3, contentType: 'image/png' })
    }
  })
  client.setSession(session())
  const file = new File([new Uint8Array([1, 2, 3])], 'pixel.png', { type: 'image/png' })
  const result = await client.uploadMedia(file)
  assert.equal(result.url, '/images/test.png')
  assert.equal(captured.url, '/api/media/upload')
  assert.equal(captured.options.method, 'POST')
  assert.equal(captured.options.headers.get('Authorization'), 'Bearer access-old')
  assert.equal(captured.options.headers.has('Content-Type'), false)
  assert.ok(captured.options.body instanceof FormData)
})

test('gateway commands use new payloads and map profiles, likes, conversations and messages', async () => {
  const card = {
    id: 'peer-1', username: 'peer', displayName: 'Пир', bio: 'bio', city: 'Москва', photos: ['https://x/1.jpg'],
    avatarUrl: null, interests: ['Кофе'], goals: ['Общение'], sign: 'Овен', gender: null, age: 27,
  }
  const my = myProfile()
  const gateway = fakeGateway((type, payload) => {
    switch (type) {
      case 'profiles.me': return my
      case 'profiles.update': return { ...my, card: { ...my.card, displayName: payload.displayName }, birthDate: payload.birthDate ?? my.birthDate }
      case 'matching.feed': return [card]
      case 'profiles.get': return { ...card, id: payload.peerId }
      case 'matching.likes': return { likedUserIds: ['peer-1'], incomingUserIds: [], blockedUserIds: [], passedUserIds: [], savedNames: {} }
      case 'matching.like': return { targetUserId: payload.peerId, isMatch: true, conversationId: 'conversation-1', matchId: 'match-1' }
      case 'matching.pass': return null
      case 'matching.list': return [{ matchId: 'match-1', peerId: 'peer-1', matchedAt: '2026-10-01T00:00:00Z', displayName: 'Пир' }]
      case 'chat.list': return [{ id: 'conversation-1', userA: 'user-1', userB: 'peer-1', sequence: 5, createdAt: '2026-10-01T00:00:00Z' }]
      case 'chat.history': {
        if (payload.after != null) return [{ id: 'm5', conversationId: 'conversation-1', senderId: 'peer-1', clientMessageId: 'm5', sequence: 5, body: 'Последнее', createdAt: '2026-10-01T00:05:00Z' }]
        if (payload.limit === 1) return [{ id: 'm5', conversationId: 'conversation-1', senderId: 'peer-1', clientMessageId: 'm5', sequence: 5, body: 'Последнее', createdAt: '2026-10-01T00:05:00Z' }]
        return [
          { id: 'm5', conversationId: 'conversation-1', senderId: 'peer-1', clientMessageId: 'm5', sequence: 5, body: 'Пять', createdAt: '2026-10-01T00:05:00Z' },
          { id: 'm4', conversationId: 'conversation-1', senderId: 'user-1', clientMessageId: 'm4', sequence: 4, body: 'Четыре', createdAt: '2026-10-01T00:04:00Z' },
        ]
      }
      case 'chat.reads': return [{ conversationId: 'conversation-1', userId: 'user-1', sequence: 4 }]
      case 'chat.send': return { id: payload.clientMessageId, conversationId: payload.conversationId, senderId: 'user-1', clientMessageId: payload.clientMessageId, sequence: 6, body: payload.body, createdAt: '2026-10-01T00:06:00Z' }
      case 'chat.read': return null
      case 'tarot.draw': return { readingId: 'r1', conversationId: payload.conversationId, cards: [], interpretation: 'ok', generatedByAi: false, createdAt: '2026-10-01T00:00:00Z' }
      case 'compatibility.peer': return { version: '1.0', input_summary: { a: {}, b: {}, completeness: 'L1' }, result: { overall: 73, band: 'Хорошая совместимость', confidence_astro: 0.45, spheres: { attraction: 70, emotions: 75, household: 68, growth: 76 }, modules: [], flags: [], highlights: [], asymmetry: null, disclaimer: 'ok' } }
      default: throw new ApiError(`Unknown ${type}`, 400)
    }
  })
  const client = new ApiClient({ storage: null, gateway })
  client.setSession(session('login'))

  const me = await client.getMe()
  assert.equal(me.id, 'user-1')
  assert.equal(me.birthDate, '1997-05-10')
  assert.equal((await client.updateMe({ displayName: 'Анна', birthDate: '1997-05-11' })).displayName, 'Анна')
  assert.equal((await client.profiles(undefined, 50, 100))[0].id, 'peer-1')
  assert.equal((await client.profile('peer-1')).displayName, 'Пир')
  assert.deepEqual((await client.likes()).likedUserIds, ['peer-1'])
  const liked = await client.like('peer-1')
  assert.equal(liked.isMatch, true)
  assert.equal(liked.conversationId, 'conversation-1')
  await client.pass('peer-2')

  const conversations = await client.conversations()
  assert.equal(conversations.length, 1)
  assert.equal(conversations[0].peer.id, 'peer-1')
  assert.equal(conversations[0].peer.displayName, 'Пир')
  assert.equal(conversations[0].lastMessageBody, 'Последнее')
  assert.equal(conversations[0].unreadCount, 1)

  const page = await client.messages('conversation-1', 5)
  assert.deepEqual(page.items.map((item) => item.seq), [4, 5])
  assert.equal(page.hasMore, false)
  assert.deepEqual(page.items[0], { ...mapGatewayMessage({ id: 'm4', conversationId: 'conversation-1', senderId: 'user-1', clientMessageId: 'm4', sequence: 4, body: 'Четыре', createdAt: '2026-10-01T00:04:00Z' }), seq: 4 })
  assert.equal((await client.sendMessage('conversation-1', 'Текст', 'm6')).seq, 6)
  assert.equal(await client.markRead('conversation-1', 6), true)
  assert.equal((await client.tarotDraw('conversation-1', 'Вопрос')).interpretation, 'ok')
  assert.equal((await client.compatibility('peer-1')).result.overall, 73)

  const calls = Object.fromEntries(gateway.calls.map((call) => [call.type, call.payload]))
  assert.deepEqual(calls['matching.feed'], { limit: 50, offset: 100 })
  assert.deepEqual(calls['matching.like'], { peerId: 'peer-1' })
  assert.deepEqual(calls['matching.pass'], { peerId: 'peer-2' })
  assert.deepEqual(calls['chat.send'], { conversationId: 'conversation-1', clientMessageId: 'm6', body: 'Текст' })
  assert.deepEqual(calls['tarot.draw'], { conversationId: 'conversation-1', question: 'Вопрос' })
  assert.deepEqual(calls['compatibility.peer'], { peerId: 'peer-1' })
})

function myProfile() {
  return {
    card: { id: 'user-1', username: 'rodik', displayName: 'Rodik', bio: 'bio', city: 'Moscow', photos: [], avatarUrl: null, interests: [], goals: [], sign: 'Овен', gender: null, age: 29 },
    visible: true, birthDate: '1997-05-10', birthTime: null, birthCity: null,
  }
}

test('simultaneous expired-token requests rotate the refresh token only once', async () => {
  const refresh = deferred()
  let refreshCalls = 0
  const authorizations = []
  const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async (url, options) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls++
      assert.deepEqual(JSON.parse(options.body), { refreshToken: 'refresh-old' })
      assert.equal(options.headers.has('Authorization'), false)
      await refresh.promise
      return json(gatewayAuth('new'))
    }
    authorizations.push(options.headers.get('Authorization'))
    return json([])
  } })
  client.setSession(session('old', true))
  const first = client.request('/test')
  const second = client.request('/test')
  refresh.resolve()
  await Promise.all([first, second])
  assert.equal(refreshCalls, 1)
  assert.deepEqual(authorizations, ['Bearer access-new', 'Bearer access-new'])
  assert.equal(client.getSession().refreshToken, 'refresh-new')
})

test('a delayed 401 from another request reuses the newly rotated token', async () => {
  const delayedUnauthorized = deferred()
  const firstRetry = deferred()
  let protectedCalls = 0
  let refreshCalls = 0
  const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async (url, options) => {
    if (url.endsWith('/auth/refresh')) { refreshCalls++; return json(gatewayAuth('rotated')) }
    protectedCalls++
    if (options.headers.get('Authorization') === 'Bearer access-old') {
      if (protectedCalls === 2) await delayedUnauthorized.promise
      return json({ error: 'Access token expired' }, 401)
    }
    firstRetry.resolve()
    return json([])
  } })
  client.setSession(session())
  const first = client.request('/test')
  const second = client.request('/test')
  await firstRetry.promise
  delayedUnauthorized.resolve()
  await Promise.all([first, second])
  assert.equal(refreshCalls, 1)
  assert.equal(protectedCalls, 4)
})

test('an invalid refresh session is removed from memory and storage', async () => {
  for (const status of [401, 403]) {
    const storage = memoryStorage()
    const client = new ApiClient({ storage, gateway: fakeGateway(), fetch: async () => json({ error: 'Refresh token revoked' }, status) })
    client.setSession(session('old', true))
    await assert.rejects(client.getAccessToken(), (error) => error instanceof ApiError && error.status === status)
    assert.equal(client.getSession(), null)
    assert.equal(new ApiClient({ storage }).getSession(), null)
  }
})

test('transient refresh failures retain the session and allow a later retry', async () => {
  let attempts = 0
  const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async () => {
    if (++attempts === 1) throw new TypeError('Network unavailable')
    return json(gatewayAuth('recovered'))
  } })
  client.setSession(session('old', true))
  await assert.rejects(client.getAccessToken(), (error) => error instanceof ApiError && error.status === 0)
  assert.equal(client.getSession().refreshToken, 'refresh-old')
  assert.equal(await client.getAccessToken(), 'access-recovered')
})

test('finishing an in-flight refresh cannot undo logout or replace a new login', async () => {
  for (const replacement of [null, session('another-login')]) {
    const response = deferred()
    const storage = memoryStorage()
    const client = new ApiClient({ storage, gateway: fakeGateway(), fetch: async () => response.promise })
    client.setSession(session('old', true))
    const refreshing = client.getAccessToken()
    client.setSession(replacement)
    response.resolve(json(gatewayAuth('too-late')))
    await assert.rejects(refreshing, (error) => error instanceof ApiError && error.status === 401)
    assert.deepEqual(client.getSession(), replacement)
    assert.deepEqual(new ApiClient({ storage }).getSession(), replacement)
  }
})

test('a stale 401 cannot replay an old write request after another login, even into the same account', async () => {
  for (const replacement of [session('same-account-login'), { ...session('account-b'), user: { ...account, id: 'user-2' } }]) {
    const response = deferred()
    const sent = []
    const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async (_url, options) => {
      sent.push({ authorization: options.headers.get('Authorization'), body: options.body })
      if (sent.length === 1) return response.promise
      return json({ status: 'ok' })
    } })
    client.setSession(session('account-a'))
    const pending = client.request('/compatibility/with/peer-1', { method: 'POST', body: '{}' })
    await Promise.resolve()
    client.setSession(null)
    client.setSession(replacement)
    response.resolve(json({ error: 'Access token expired' }, 401))
    await assert.rejects(pending, (error) => error instanceof ApiError && error.status === 401)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].authorization, 'Bearer access-account-a')
    assert.deepEqual(client.getSession(), replacement)
  }
})

test('an old successful response is rejected after logout or account replacement', async () => {
  for (const replacement of [null, session('same-account-login'), { ...session('account-b'), user: { ...account, id: 'user-2' } }]) {
    const response = deferred()
    const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async () => response.promise })
    client.setSession(session('account-a'))
    const pending = client.request('/test')
    await Promise.resolve()
    client.setSession(replacement)
    response.resolve(json({ ok: true }))
    await assert.rejects(pending, (error) => error instanceof ApiError && error.status === 401)
    assert.deepEqual(client.getSession(), replacement)
  }
})

test('JSON errors, ASP.NET validation problems and non-JSON proxy failures surface usable errors', async () => {
  const cases = [
    { response: json({ error: 'Peer not found' }, 404), status: 404, message: /Peer not found/ },
    { response: json({ detail: 'Укажите дату рождения' }, 400), status: 400, message: /Укажите дату рождения/ },
    { response: json({ title: 'Validation failed', errors: { Username: ['Required username.'], Password: ['Password too short.'] } }, 400), status: 400, message: /Required username.*Password too short/ },
    { response: new Response('<html>Bad Gateway</html>', { status: 502 }), status: 502, message: /API|прокси/ },
  ]
  for (const item of cases) {
    const client = new ApiClient({ storage: null, gateway: fakeGateway(), fetch: async () => item.response })
    await assert.rejects(client.request('/test', {}, false), (error) => error instanceof ApiError && error.status === item.status && item.message.test(error.message))
  }
})

test('an aborted profile request is not converted into an API failure or logout', async () => {
  const controller = new AbortController()
  const gateway = fakeGateway(() => { throw new Error('gateway should not be called') })
  const client = new ApiClient({ storage: null, gateway })
  client.setSession(session())
  controller.abort()
  await assert.rejects(client.profiles(controller.signal), { name: 'AbortError' })
  assert.equal(client.getSession().accessToken, 'access-old')
  assert.equal(gateway.calls.length, 0)
})

test('profile pagination sends explicit limit and offset over the gateway', async () => {
  const gateway = fakeGateway(() => [])
  const client = new ApiClient({ storage: null, gateway })
  client.setSession(session())
  await client.profiles(undefined, 50, 100)
  await client.profiles()
  assert.deepEqual(gateway.calls[0], { type: 'matching.feed', payload: { limit: 50, offset: 100 } })
  assert.deepEqual(gateway.calls[1], { type: 'matching.feed', payload: { limit: 100, offset: 0 } })
})

test('corrupt or unavailable browser storage does not break startup or login', async () => {
  const corrupt = new ApiClient({ storage: { getItem: () => 'not json', setItem() {}, removeItem() {} } })
  assert.equal(corrupt.getSession(), null)
  const unavailable = { getItem() { throw new Error('Access denied') }, setItem() { throw new Error('Quota') }, removeItem() { throw new Error('Access denied') } }
  const client = new ApiClient({ storage: unavailable, gateway: fakeGateway(), fetch: async () => json(gatewayAuth('memory-only')) })
  await client.register({ username: 'rodik', password: 'test-password', email: 'rodik@example.test' })
  assert.equal(client.getSession().accessToken, 'access-memory-only')
})
