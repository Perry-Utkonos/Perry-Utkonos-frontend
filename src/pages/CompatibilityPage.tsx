import { useEffect, useState } from 'react'
import { ArrowLeft, Sparkles } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import type { CompatibilityReport } from '../api/contracts'
import type { User } from '../types'
import CentaurIcon from '../components/CentaurIcon'
import Avatar from '../components/Avatar'
import { api } from '../api'
import { errorMessage } from '../api/profiles'

interface CompatibilityPageProps {
  user: User
  me: User
}

const moduleNames: Record<string, string> = {
  matrix: 'Матрица судьбы',
  synastry: 'Синастрия',
  composite: 'Композит пары',
  pythagoras: 'Квадрат Пифагора',
  chinese: 'Китайский год',
  numerology: 'Нумерология',
  tarot: 'Аркан пары',
  moon_phase: 'Фаза луны',
  planetary_day: 'Планетарный день',
}

const sphereNames: [keyof CompatibilityReport['result']['spheres'], string][] = [
  ['attraction', 'Притяжение'],
  ['emotions', 'Эмоции'],
  ['household', 'Быт'],
  ['growth', 'Рост'],
]

export default function CompatibilityPage({ user, me }: CompatibilityPageProps) {
  const navigate = useNavigate()
  const sharedInterests = user.interests.filter((interest) => me.interests.includes(interest))
  const [report, setReport] = useState<CompatibilityReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true); setError(null)
    api.compatibility(user.id).then((value) => { if (active) setReport(value) })
      .catch((cause) => { if (active) { setReport(null); setError(errorMessage(cause)) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [user.id, revision])

  const result = report?.result
  const score = result?.overall ?? null
  const highlights = result?.highlights?.slice(0, 4) ?? []

  return (
    <section className="page compatibility-page">
      <header className="page-header"><button className="icon-button" onClick={() => navigate(-1)} aria-label="Назад"><ArrowLeft size={20} /></button><p className="header-title">Ваша совместимость</p><span className="header-spacer" /></header>
      <div className="compat-hero">
        <div className="compat-photos"><Avatar src={me.photos[0]} alt="Ваше фото" /><span><CentaurIcon monochrome /></span><Avatar src={user.photos[0]} alt={`Фото ${user.name}`} /></div>
        <p className="eyebrow">{me.name} + {user.name}</p>
        <div className="score-ring" style={score === null ? { background: 'var(--line)' } : { background: `conic-gradient(var(--primary) 0 ${score}%, var(--accent) ${score}% 100%)` }}><div><strong>{loading ? '…' : score === null ? '✧' : `${score}%`}</strong><span>{score === null ? 'ваша пара' : 'совместимость'}</span></div></div>
        <h1>{result ? result.band : loading ? 'Считаем совместимость…' : error ? 'Расчёт пока недоступен' : 'Есть о чём узнать'}</h1>
        <p className="compat-summary">{result ? (highlights[0]?.text ?? `Посмотрите, что вас с ${user.name} объединяет.`) : loading ? 'Смотрим даты рождения и складываем символические подсказки для вашей пары.' : error ?? `Посмотрите, что вас с ${user.name} объединяет.`}</p>
        {error && <div className="compat-retry"><button className="text-button" onClick={() => setRevision((value) => value + 1)}>Попробовать снова</button><Link className="text-button" to="/me">Заполнить анкету</Link></div>}
      </div>

      {result && <div className="compat-breakdown">
        <article className="compat-detail-card compat-spheres">
          <span className="breakdown-icon">✦</span>
          <div className="compat-spheres-body">
            <strong>Сферы пары</strong>
            <div className="sphere-list">{sphereNames.map(([key, label]) => <div className="sphere-row" key={key}><span>{label}</span><div className="sphere-track"><i style={{ width: `${Math.max(0, Math.min(100, result.spheres[key]))}%` }} /></div><b>{result.spheres[key]}</b></div>)}</div>
          </div>
        </article>
        {highlights.slice(1).map((item, index) => <article className="compat-detail-card" key={`${item.module}-${index}`}><span className="breakdown-icon"><Sparkles size={19} /></span><div><strong>{moduleNames[item.module] ?? item.module}</strong><p>{item.text}</p></div></article>)}
      </div>}

      <div className="compat-breakdown compat-static">
        <article className="compat-detail-card"><span className="breakdown-icon"><Sparkles size={19} /></span><div><strong>Общие интересы</strong><p>{sharedInterests.length ? `Вам обоим близки ${sharedInterests.slice(0, 2).join(' и ').toLowerCase()}. Это отличный повод начать разговор.` : 'Разные увлечения — ещё один повод делиться открытиями.'}</p><div className="interest-list">{sharedInterests.map((interest) => <span key={interest}>{interest}</span>)}</div></div></article>
        <article className="compat-detail-card"><span className="breakdown-icon zodiac">✧</span><div><strong>Звёздный дуэт</strong><p>{user.sign && me.sign ? 'Ваши знаки могут стать поводом для разговора. Узнайте друг друга ближе.' : 'Добавьте знак зодиака в свою анкету и узнайте знак собеседника.'}</p><span className="zodiac-chips">{user.sign || 'Не указан'} <i>✦</i> {me.sign || 'Не указан'}</span></div></article>
      </div>

      {result && result.modules?.length > 0 && <div className="compat-modules">
        <h3>Что говорит расчёт</h3>
        {result.modules.slice(0, 5).map((module) => <article className="compat-module-row" key={module.id}>
          <div><strong>{moduleNames[module.id] ?? module.id}</strong><span>{Math.round(module.score)}%</span></div>
          <p>{module.summary}</p>
        </article>)}
      </div>}

      <Link className="button button-primary button-wide reading-cta" to="/subscription">Узнать подробный расклад</Link>
      <p className="disclaimer">{result?.disclaimer ?? 'Совместимость — лёгкая подсказка для знакомства, а не предсказание.'}</p>
    </section>
  )
}
