import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import ts from 'typescript'

// Run against an isolated ASP.NET + PostgreSQL deployment:
// FATE_TEST_API=http://127.0.0.1:8080/api node --test tests/backend-integration.mjs
const apiUrl = process.env.FATE_TEST_API
const wsUrl = process.env.FATE_TEST_WS ?? (apiUrl ? new URL('/ws', apiUrl).href.replace(/^http/, 'ws') : '')
const source = ts.transpileModule(fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const { ApiClient, ApiError } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

test('real backend: auth, profiles, compatibility, mutual likes, gateway chat and tarot', { skip: !apiUrl, timeout: 120_000 }, async (t) => {
  const suffix = randomUUID().slice(0, 8)
  const clients = ['alice', 'bob', 'mallory'].map(() => new ApiClient({ baseUrl: apiUrl, wsUrl, storage: null }))
  const [alice, bob, mallory] = clients
  t.after(() => { for (const client of clients) client.setSession(null) })
  const password = 'Integration-Password-42!'
  let aliceId, bobId, conversationId

  await t.test('http api rejects missing authentication', async () => {
    const response = await fetch(`${apiUrl.replace(/\/api$/, '')}/api/health`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).status, 'ok')
    const protectedResponse = await fetch(`${apiUrl}/compatibility/with/${randomUUID()}`, { method: 'POST' })
    assert.equal(protectedResponse.status, 401)
  })

  await t.test('register, login and refresh rotate real tokens and reject a reused refresh token', async () => {
    for (const [index, name] of ['alice', 'bob', 'mallory'].entries()) {
      const result = await clients[index].register({
        username: `${name}_${suffix}`, password, email: `${name}_${suffix}@example.test`,
        displayName: name, birthDate: index === 0 ? '2000-05-10' : '1999-03-12',
      })
      assert.match(result.user.id, /^[0-9a-f-]{36}$/)
      assert.ok(result.accessToken)
      assert.ok(result.refreshToken)
    }
    aliceId = alice.getSession().user.id
    bobId = bob.getSession().user.id
    const oldRefresh = alice.getSession().refreshToken
    const login = await alice.login({ username: `alice_${suffix}`, password })
    assert.equal(login.user.id, aliceId)
    const refreshed = await alice.request('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: oldRefresh }) }, false)
    await assert.rejects(alice.request('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: oldRefresh }) }, false), (error) => error instanceof ApiError && error.status === 401)
    assert.equal((await alice.getMe()).id, aliceId)
    assert.ok(refreshed.accessToken)
  })

  await t.test('profiles, birth dates, feed and compatibility work through the gateway', async () => {
    const profile = { displayName: 'Alice Integration', city: 'Казань', bio: 'Проверка реального API', interests: ['Книги'], sign: 'Телец', photos: ['/images/mila-portrait.jpg'], goals: ['Общение'], gender: 'female', avatarUrl: '/images/mila-portrait.jpg', visible: true }
    await alice.updateMe(profile)
    await bob.updateMe({ displayName: 'Bob Integration', city: 'Москва', bio: 'Вторая анкета', interests: ['Музыка'], sign: 'Лев', photos: ['/images/leo-portrait.jpg'], goals: ['Общение'], gender: 'male', avatarUrl: '/images/leo-portrait.jpg', visible: true })
    const saved = await alice.getMe()
    assert.equal(saved.city, profile.city)
    assert.equal(saved.bio, profile.bio)
    assert.equal(saved.birthDate, '2000-05-10')
    assert.equal(saved.visible, true)
    assert.equal(saved.onboardingCompleted, true)
    assert.deepEqual(saved.interests, profile.interests)
    const feed = await alice.profiles()
    assert.ok(feed.some((user) => user.id === bobId))
    assert.ok(!feed.some((user) => user.id === aliceId))
    assert.equal((await bob.profile(aliceId)).displayName, profile.displayName)
    const report = await bob.compatibility(aliceId)
    assert.ok(report.result.overall >= 0 && report.result.overall <= 100)
    assert.equal(report.result.modules.length, 9)
    const httpReport = await bob.request(`/compatibility/with/${aliceId}`, { method: 'POST' })
    assert.equal(httpReport.result.overall, report.result.overall)
  })

  await t.test('mutual likes create one conversation and live chat reaches the peer', async () => {
    assert.equal((await alice.like(bobId)).isMatch, false)
    const live = []
    const off = bob.onGatewayEvent('chat.message.sent', (frame) => live.push(frame))
    const reciprocal = await bob.like(aliceId)
    assert.equal(reciprocal.isMatch, true)
    assert.ok(reciprocal.conversationId)
    conversationId = reciprocal.conversationId
    const messageId = randomUUID()
    const sent = await alice.sendMessage(conversationId, 'Привет из настоящего gateway 👋', messageId)
    assert.equal(sent.senderId, aliceId)
    const repeated = await alice.sendMessage(conversationId, 'Привет из настоящего gateway 👋', messageId)
    assert.equal(repeated.id, sent.id)
    assert.equal(repeated.seq, sent.seq)
    const history = await bob.messages(conversationId)
    assert.equal(history.items.filter((message) => message.id === sent.id).length, 1)
    for (let i = 0; i < 50 && !live.some((frame) => frame.message.id === sent.id); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    assert.ok(live.some((frame) => frame.message.id === sent.id))
    off()
    await assert.rejects(mallory.messages(conversationId), (error) => error instanceof ApiError && [403, 404].includes(error.status))
    await bob.markRead(conversationId, sent.seq)
    const reads = await alice.reads(conversationId)
    assert.equal(reads.find((item) => item.userId === bobId)?.sequence, sent.seq)
    const conversation = (await bob.conversations()).find((item) => item.id === conversationId)
    assert.equal(conversation.peer.id, aliceId)
    assert.equal(conversation.unreadCount, 0)
  })

  await t.test('tarot reading returns cards and an interpretation for a matched pair', async () => {
    const reading = await alice.tarotDraw(conversationId, 'Что нас объединяет?')
    assert.equal(reading.conversationId, conversationId)
    assert.ok(reading.cards.length >= 2)
    assert.ok(reading.interpretation.length > 10)
    assert.equal(reading.generatedByAi, false)
  })

  await t.test('recommendations for matches include the compatibility score', async () => {
    const recommendations = await alice.recommendations()
    const forBob = recommendations.find((item) => item.targetUserId === bobId)
    assert.ok(forBob, 'recommendation for the matched peer should exist')
    assert.ok(forBob.score >= 0 && forBob.score <= 100)
    assert.match(forBob.reason, /Совместимость пары:/)
  })
})
