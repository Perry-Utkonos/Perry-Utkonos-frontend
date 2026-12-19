import { useCallback, useEffect, useRef, useState } from 'react'
import { api, demo } from '../api'
import { mapGatewayMessage } from '../api/client'
import type { ConversationDto, GatewayMessage, MessageDto } from '../api/contracts'
import { errorMessage } from '../api/profiles'
import { fetchCatchup, mergeMessages } from './chatMessages'

export function useChats(userId: string) {
  const [conversations, setConversations] = useState<ConversationDto[]>([])
  const [messages, setMessages] = useState<Record<string, MessageDto[]>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [historyErrors, setHistoryErrors] = useState<Record<string, string | null>>({})
  const [historyLoading, setHistoryLoading] = useState<Record<string, boolean>>({})
  const [hasMore, setHasMore] = useState<Record<string, boolean>>({})
  const [connectionState, setConnectionState] = useState('connecting')
  const [typingUntil] = useState<Record<string, number>>({})
  const [readReceipts, setReadReceipts] = useState<Record<string, number>>({})
  const messageCache = useRef<Record<string, MessageDto[]>>({})
  const alive = useRef(true)
  const listRevision = useRef(0)
  const cursors = useRef<Record<string, number | null>>({})
  const requested = useRef(new Set<string>())
  const historyRequests = useRef(new Set<string>())
  // A live event may be ahead of missed history. Only REST/gateway catchup advances this cursor.
  const syncedSeq = useRef<Record<string, number>>({})
  const pendingHistory = useRef(new Set<string>())

  const refresh = useCallback(async () => {
    const revision = ++listRevision.current
    try {
      const result = await api.conversations()
      if (alive.current && revision === listRevision.current) { setConversations(result); setError(null) }
    } catch (cause) { if (alive.current && revision === listRevision.current) setError(errorMessage(cause)) }
    finally { if (alive.current) setLoading(false) }
  }, [])

  const receive = useCallback((message: MessageDto) => {
    if (!alive.current) return
    const next = { ...messageCache.current, [message.conversationId]: mergeMessages(messageCache.current[message.conversationId] ?? [], [message]) }
    messageCache.current = next
    setMessages(next)
  }, [])

  const loadReads = useCallback(async (id: string) => {
    try {
      const reads = await api.reads(id)
      if (!alive.current) return
      const peerRead = reads.filter((item) => item.userId !== userId).reduce((max, item) => Math.max(max, item.sequence), 0)
      if (peerRead > 0) setReadReceipts((current) => ({ ...current, [id]: Math.max(current[id] ?? 0, peerRead) }))
    } catch { /* read receipts are auxiliary */ }
  }, [userId])

  const loadHistory = useCallback(async (id: string, older = false) => {
    const key = `${id}:${older ? 'older' : 'latest'}`
    if (historyRequests.current.has(key)) {
      if (!older) pendingHistory.current.add(id)
      return
    }
    historyRequests.current.add(key)
    requested.current.add(id)
    setHistoryLoading((current) => ({ ...current, [id]: true }))
    setHistoryErrors((current) => ({ ...current, [id]: null }))
    try {
      const knownSeq = syncedSeq.current[id] ?? 0
      const result = older ? null : await fetchCatchup((before) => api.messages(id, before), knownSeq)
      const page = result?.firstPage ?? await api.messages(id, cursors.current[id] ?? undefined)
      if (!alive.current) return
      receivePage(id, result?.items ?? page.items)
      if (!older) syncedSeq.current[id] = Math.max(knownSeq, page.items[page.items.length - 1]?.seq ?? 0)
      if (older || !(id in cursors.current)) {
        cursors.current[id] = page.nextCursor
        setHasMore((current) => ({ ...current, [id]: page.hasMore }))
      }
      void loadReads(id)
    } catch (cause) { if (alive.current) setHistoryErrors((current) => ({ ...current, [id]: errorMessage(cause) })) }
    finally {
      historyRequests.current.delete(key)
      if (alive.current) setHistoryLoading((current) => ({ ...current, [id]: false }))
      if (!older && pendingHistory.current.delete(id) && alive.current) void loadHistory(id)
    }
    function receivePage(conversationId: string, items: MessageDto[]) {
      const next = { ...messageCache.current, [conversationId]: mergeMessages(messageCache.current[conversationId] ?? [], items) }
      messageCache.current = next
      setMessages(next)
    }
  }, [loadReads])

  useEffect(() => {
    alive.current = true
    if (demo) {
      setConnectionState('connected')
      void refresh()
      return () => { alive.current = false }
    }
    let disposed = false
    const offConnection = api.onConnection((state) => {
      if (disposed) return
      setConnectionState(state)
      if (state === 'connected') {
        void refresh()
        requested.current.forEach((id) => { void loadHistory(id) })
      }
    })
    const offMessage = api.onGatewayEvent<{ eventId: string; message: GatewayMessage }>('chat.message.sent', (payload) => {
      if (disposed || !payload?.message) return
      receive(mapGatewayMessage(payload.message))
      void refresh()
    })
    const offMatch = api.onGatewayEvent('matching.created', () => { if (!disposed) void refresh() })
    const offEnded = api.onGatewayEvent('matching.ended', () => { if (!disposed) void refresh() })
    setConnectionState(api.connectionState())
    void refresh()
    const onFocus = () => {
      if (disposed || document.hidden) return
      void refresh()
      requested.current.forEach((id) => { void loadHistory(id); void loadReads(id) })
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      disposed = true; alive.current = false
      offConnection(); offMessage(); offMatch(); offEnded()
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [userId, receive, refresh, loadHistory, loadReads])

  async function sendMessage(id: string, text: string, clientMessageId: string) {
    const message = await api.sendMessage(id, text, clientMessageId)
    receive(message)
    await refresh()
  }
  const markRead = useCallback(async (id: string, seq: number) => {
    if (seq <= 0) return false
    try {
      await api.markRead(id, seq)
      if (alive.current) setConversations((current) => current.map((item) => item.id === id && seq >= item.lastSeq ? { ...item, unreadCount: 0 } : item))
      return true
    } catch { return false }
  }, [])
  const typing = useCallback((_id: string) => undefined, [])

  return { conversations, messages, loading, error, refresh, historyErrors, historyLoading, hasMore, loadHistory, sendMessage, markRead, typing, typingUntil, readReceipts, connectionState }
}

export type ChatsState = ReturnType<typeof useChats>
