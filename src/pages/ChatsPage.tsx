import { useEffect } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import CentaurIcon from '../components/CentaurIcon'
import Avatar from '../components/Avatar'
import PageState from '../components/PageState'
import type { ChatsState } from '../hooks/useChats'
import type { User } from '../types'
import { formatConversationTime } from '../chatTime'

export default function ChatsPage({ chats }: { chats: ChatsState; users: User[] }) {
  useEffect(() => { void chats.refresh() }, [chats.refresh])
  return <section className="page chats-page">
    <header className="page-header chats-header"><h1>Чаты</h1><CentaurIcon monochrome className="chats-header-centaur" /></header>
    {chats.error && <PageState title="Не удалось обновить чаты" message={chats.error} retry={() => { void chats.refresh() }} />}
    {chats.loading ? <PageState title="Загружаем чаты…" /> : chats.conversations.length === 0 && !chats.error ? <PageState title="Ваш первый разговор ещё впереди" message="Поставьте взаимный лайк в ленте — после этого здесь появится чат." /> : <div className="chat-list">
      {chats.conversations.map((chat) => <Link className="chat-row" key={chat.id} to={`/chat/${chat.id}`}>
        <span className="chat-avatar"><Avatar src={chat.peer.avatarUrl} /></span>
        <span className="chat-info"><strong>{chat.peer.displayName || chat.peer.username}</strong><span>{chat.lastMessageBody || 'Начните разговор'}</span></span>
        <span className="chat-time"><time className="chat-timestamp" dateTime={chat.lastMessageAt ?? undefined}>{formatConversationTime(chat.lastMessageAt)}</time>{chat.unreadCount > 0 && <i>{chat.unreadCount}</i>}</span><ChevronRight className="chat-chevron" size={16} />
      </Link>)}
    </div>}
  </section>
}
