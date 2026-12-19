import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ChevronRight, Crown, Edit3, MapPin, Settings } from 'lucide-react'
import { Link } from 'react-router-dom'
import CentaurIcon from '../components/CentaurIcon'
import Avatar from '../components/Avatar'
import { useAuth } from '../auth/AuthContext'
import { api } from '../api'
import { errorMessage, toUser } from '../api/profiles'

const SIGN_NAMES: Record<string, string> = {
  aries: 'Овен', taurus: 'Телец', gemini: 'Близнецы', cancer: 'Рак', leo: 'Лев', virgo: 'Дева',
  libra: 'Весы', scorpio: 'Скорпион', sagittarius: 'Стрелец', capricorn: 'Козерог', aquarius: 'Водолей', pisces: 'Рыбы',
}
const signName = (sign: string | null | undefined) => sign ? (SIGN_NAMES[sign.toLowerCase()] ?? sign) : '—'
const FIELD_NAMES: Record<string, string> = {
  birthDate: 'дата рождения', displayName: 'имя', gender: 'пол', city: 'город', bio: 'о себе',
  interests: 'интересы', goals: 'цели', photos: 'фото',
}
const missingText = (fields: string[] | undefined) => (fields ?? []).map((field) => FIELD_NAMES[field] ?? field).join(', ')

export default function ProfilePage() {
  const { profile, session, updateProfile, logout } = useAuth()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const photosRef = useRef<HTMLTextAreaElement>(null)
  const avatarRef = useRef<HTMLInputElement>(null)
  if (!profile) return null
  const me = toUser(profile)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const list = (name: string) => [...new Set(field(name).split(/[,\n]/).map((item) => item.trim()).filter(Boolean))]
    setSaving(true); setError(null); setSaved(false)
    try {
      const visible = data.get('visible') === 'on'
      const next = await api.updateMe({ displayName: field('name'), city: field('city'), bio: field('bio'), interests: list('interests'), goals: list('goals'), sign: field('sign') || null, photos: list('photos'), avatarUrl: field('avatarUrl') || null, gender: field('gender') || null, visible })
      updateProfile(next); setEditing(false); setSaved(true)
    } catch (cause) { setError(errorMessage(cause)) } finally { setSaving(false) }
  }
  async function uploadImage(event: ChangeEvent<HTMLInputElement>, target: 'photos' | 'avatar') {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true); setError(null)
    try {
      const uploaded = await api.uploadMedia(file)
      if (target === 'photos' && photosRef.current) {
        const current = photosRef.current.value.trim()
        photosRef.current.value = current ? `${current}\n${uploaded.url}` : uploaded.url
      } else if (target === 'avatar' && avatarRef.current) {
        avatarRef.current.value = uploaded.url
      }
    } catch (cause) { setError(errorMessage(cause)) } finally { setUploading(false) }
  }
  async function publish() {
    setPublishing(true); setError(null); setSaved(false)
    try { const next = await api.updateMe({ visible: true }); updateProfile(next); setSaved(true) }
    catch (cause) { setError(errorMessage(cause)) } finally { setPublishing(false) }
  }
  return <section className="page own-profile-page">
    <header className="page-header profile-page-header"><h1>Профиль</h1><CentaurIcon monochrome className="profile-header-centaur" /><Link className="icon-button" to="/settings" aria-label="Открыть настройки"><Settings size={19} /></Link></header>
    {!editing ? <>
      <div className="own-profile-card">
        <div className="own-photo"><Avatar src={me.photos[0]} alt={me.name} /><button aria-label="Изменить анкету" onClick={() => { setEditing(true); setSaved(false) }}><Edit3 size={15} /></button></div>
        <h2>{me.name}{me.age !== null && <span>, {me.age}</span>}</h2>{me.city && <p className="profile-location"><MapPin size={15} />{me.city}</p>}
        <p className="own-bio">{me.bio || 'Расскажите о себе, чтобы начать знакомство.'}</p>
        <div className="interest-list detail-interests">{me.interests.map((interest) => <span key={interest}>{interest}</span>)}</div>
        {me.sign && <div className="profile-zodiac">✧ {me.sign}</div>}
        {session?.user.natalChart && <div className="natal-chart">
          <h3>Натальная карта</h3>
          <p>Солнце: {signName(session.user.natalChart.sunSign)} · Луна: {signName(session.user.natalChart.moonSign)}{session.user.natalChart.ascendantSign ? ` · Асцендент: ${signName(session.user.natalChart.ascendantSign)}` : ''}</p>
          {session.user.natalChart.approximate && <small>Расчёт приблизительный: для точной карты нужны время и координаты рождения.</small>}
        </div>}
      </div>
      {(!profile.onboardingCompleted || !profile.visible) && <div className="onboarding-status">
        {!profile.onboardingCompleted
          ? <p className="api-notice">Анкета пока не опубликована. Заполните: {missingText(profile.missingFields)}.</p>
          : <p className="api-notice">Анкета заполнена, но скрыта из ленты.</p>}
        <div className="form-actions">
          {!profile.onboardingCompleted && <button className="button button-subtle" type="button" onClick={() => { setEditing(true); setSaved(false) }}>Заполнить анкету</button>}
          {profile.onboardingCompleted && !profile.visible && <button className="button button-primary" type="button" disabled={publishing} onClick={() => { void publish() }}>{publishing ? 'Публикуем…' : 'Опубликовать анкету'}</button>}
        </div>
      </div>}
      {error && !editing && <p className="api-error" role="alert">{error}</p>}
      {saved && <p className="saved-notice" role="status">Анкета сохранена.</p>}
      <div className="account-actions"><button className="button button-subtle" onClick={() => setEditing(true)}>Редактировать анкету</button><button className="text-button" onClick={logout}>Выйти</button></div>
      <Link className="premium-card" to="/subscription"><span className="premium-icon"><Crown size={20} /></span><span><strong>Подробный расклад</strong><small>Узнать о подписке</small></span><ChevronRight size={18} /></Link>
    </> : <form className="profile-form" onSubmit={save}>
      <label>Имя<input name="name" defaultValue={profile.displayName ?? profile.username} required maxLength={80} disabled={saving} /></label>
      <label>Дата рождения<input type="date" value={profile.birthDate?.slice(0, 10) ?? ''} disabled readOnly /><small>Указывается при регистрации; используется для натальной карты и совместимости.</small></label>
      <label>Пол<select name="gender" defaultValue={profile.gender ?? ''} required disabled={saving}><option value="">Не выбран</option><option value="female">Женский</option><option value="male">Мужской</option><option value="other">Другое</option></select></label>
      <label>Город<input name="city" defaultValue={profile.city} maxLength={120} disabled={saving} /></label>
      <label>О себе<textarea name="bio" defaultValue={profile.bio} maxLength={500} disabled={saving} /></label>
      <label>Интересы через запятую<input name="interests" defaultValue={profile.interests.join(', ')} maxLength={500} disabled={saving} /></label>
      <label>Цели знакомства через запятую<input name="goals" defaultValue={profile.goals.join(', ')} maxLength={500} disabled={saving} /></label>
      <label>Знак зодиака<select name="sign" defaultValue={profile.sign || ''} disabled={saving}><option value="">Не указан</option>{['Овен','Телец','Близнецы','Рак','Лев','Дева','Весы','Скорпион','Стрелец','Козерог','Водолей','Рыбы'].map((sign) => <option key={sign}>{sign}</option>)}</select></label>
      <label>Ссылка на аватар<input ref={avatarRef} name="avatarUrl" inputMode="url" defaultValue={profile.avatarUrl ?? ''} disabled={saving || uploading} /><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={saving || uploading} onChange={(event) => uploadImage(event, 'avatar')} /><small>Или загрузите файл до 5 МБ — путь /images/... подставится автоматически.</small></label>
      <label>Фотографии: ссылки, по одной на строку<textarea ref={photosRef} name="photos" defaultValue={profile.photos.join('\n')} disabled={saving || uploading} /><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={saving || uploading} onChange={(event) => uploadImage(event, 'photos')} /><small>{uploading ? 'Загружаем изображение…' : 'Можно загрузить JPEG, PNG, WebP или GIF до 5 МБ — ссылка /images/... добавится в список.'}</small></label>
      <label className="checkbox-label"><input type="checkbox" name="visible" defaultChecked={Boolean(profile.visible)} disabled={saving || uploading} /> Показывать анкету в ленте</label>
      {error && <p className="api-error" role="alert">{error}</p>}
      <div className="form-actions"><button className="button button-primary" disabled={saving || uploading}>{uploading ? 'Загружаем…' : saving ? 'Сохраняем…' : 'Сохранить'}</button><button className="button button-subtle" type="button" disabled={saving || uploading} onClick={() => { setEditing(false); setError(null) }}>Отмена</button></div>
    </form>}
  </section>
}
