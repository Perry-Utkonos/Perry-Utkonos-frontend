import { useState, type FormEvent } from 'react'
import { RotateCcw, X } from 'lucide-react'
import CentaurIcon from './CentaurIcon'
import { api } from '../api'
import type { TarotReadingDto } from '../api/contracts'
import { errorMessage } from '../api/profiles'

interface TarotModalProps {
  conversationId: string
  peerName: string
  onClose: () => void
}

export default function TarotModal({ conversationId, peerName, onClose }: TarotModalProps) {
  const [question, setQuestion] = useState('')
  const [reading, setReading] = useState<TarotReadingDto | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function draw(event?: FormEvent) {
    event?.preventDefault()
    if (loading) return
    setLoading(true); setError(null)
    try { setReading(await api.tarotDraw(conversationId, question.trim() || undefined)) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setLoading(false) }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section className="match-modal tarot-modal" role="dialog" aria-modal="true" aria-labelledby="tarot-title">
        <button className="icon-button modal-close" onClick={onClose} aria-label="Закрыть"><X size={19} /></button>
        <div className="match-sparkle tarot-sparkle"><CentaurIcon monochrome /></div>
        <h2 id="tarot-title">Расклад Таро</h2>
        <p className="match-copy">Задайте вопрос о паре с {peerName} или доверьтесь картам — они подскажут, что важно сейчас.</p>
        <form className="tarot-form" onSubmit={draw}>
          <label>Вопрос (необязательно)<input value={question} maxLength={300} onChange={(event) => setQuestion(event.target.value)} placeholder="Например: что нас объединяет?" disabled={loading} /></label>
          {!reading && <button className="button button-primary button-wide" disabled={loading}>{loading ? 'Раскладываем…' : 'Сделать расклад'}</button>}
        </form>
        {error && <p className="api-error" role="alert">{error}</p>}
        {loading && reading && <p className="api-note tarot-note">Перетасовываем карты…</p>}
        {reading && <div className="tarot-result">
          <div className="tarot-cards">{reading.cards.map((card) => <article className={`tarot-card${card.reversed ? ' reversed' : ''}`} key={card.userId}>
            <span className="tarot-card-mark">✧</span>
            <strong>{card.name}</strong>
            <small>{card.reversed ? 'Перевёрнутая карта' : 'Прямая карта'}</small>
            <p>{card.profileSummary}</p>
          </article>)}</div>
          <p className="tarot-interpretation">{reading.interpretation}</p>
          <small className="tarot-note">{reading.generatedByAi ? 'Трактовка сформирована AI' : 'Локальная трактовка без AI'}</small>
          <button className="button button-subtle button-wide" onClick={() => { void draw() }} disabled={loading}><RotateCcw size={15} /> {loading ? 'Раскладываем…' : 'Перетасовать заново'}</button>
        </div>}
      </section>
    </div>
  )
}
