# Контракт Perry.Api для Fate

Frontend работает с веткой backend `feat/frontend-contracts` (ответвлена от `feat/compatibility` + `feat/chat`). Это ASP.NET Core 10 + PostgreSQL. Redis и SignalR больше не используются: социальные операции и чат идут через собственный WebSocket-шлюз `/ws`.

## Запуск и окружение

| Переменная API | Назначение |
|---|---|
| `ASPNETCORE_URLS` | Адрес прослушивания, в Compose `http://+:8080`. |
| `ConnectionStrings__Auth`, `ConnectionStrings__Chat` | Одна строка подключения PostgreSQL для Auth, Chat, Profiles и Matching. |
| `Auth__Enabled`, `Chat__Enabled`, `Social__Enabled` | Включают соответствующие модули. |
| `Auth__Jwt__SigningKey` | Секрет минимум 32 байта (обязателен вне Development). |
| `Auth__Jwt__Issuer`, `Auth__Jwt__Audience` | По умолчанию `perry-api`. |
| `Database__ApplySchema` | `true` применяет встроенные SQL-схемы (`identity`, `chat`, `profiles`, `matching`) при старте. |
| `Scrapper__Enabled`, `Recommendations__Enabled` | Необязательные модули; для показа выключены. |

`GET /api/health` возвращает `200 {"status":"ok"}`, если PostgreSQL доступен. Nginx проксирует `/api/`, `/auth/` и `/ws` в `api:8080`; для `/ws` важен `Host $http_host`, потому что API сверяет authority заголовка `Origin` с `Host`.

## HTTP

| Метод | Путь | Запрос / ответ |
|---|---|---|
| POST | `/api/auth/register` (и `/auth/register`) | `{username, password, zodiacSign?, birthDate?, birthTime?, birthCity?}` → `{accessToken, expiresAt, refreshToken, refreshExpiresAt, user:{id, username, zodiacSign}}` |
| POST | `/api/auth/login` | `{username, password}` → тот же `AuthResult` |
| POST | `/api/auth/refresh` | `{refreshToken}` → ротация refresh-токена |
| POST | `/api/auth/logout` | `{refreshToken}` → `204` |
| GET | `/api/auth/me` | `{id, username, zodiacSign}` |
| POST | `/api/compatibility/with/{peerId}` | Требует Bearer. Даты рождения обоих участников берутся на сервере из анкет. → отчёт совместимости. |
| POST | `/api/compatibility/calculate` | Публичный расчёт по переданным `a`/`b` (`birth_date`, опционально время/место/часовой пояс). |

Имя пользователя: 3–32 символа `[A-Za-z0-9_]`. Пароль: 8–128 символов. Access-токен живёт 10 минут, сессия до 14 дней. JWT передаётся в `Authorization: Bearer` для HTTP и в query `access_token` для WebSocket.

## WebSocket-шлюз

Подключение: `/ws?access_token=<JWT>`. Формат команд:

```json
{"type":"profiles.me","requestId":"42","payload":{}}
```

Ответ: `{type:"result", requestId, payload}` или `{type:"error", requestId, status, detail}`. Серверные события приходят без `requestId`.

| Команда | Payload | Ответ |
|---|---|---|
| `profiles.me` | `{}` | `{card, visible, birthDate, birthTime, birthCity}` |
| `profiles.get` | `{peerId}` | `ProfileCard` |
| `profiles.update` | Частичное обновление: `displayName, bio, city, photos, visible, interests, goals, avatarUrl, sign, gender, birthDate, birthTime, birthCity` | `MyProfile` |
| `matching.feed` | `{limit, offset}` | `ProfileCard[]` без собственной анкеты, просмотренных и скрытых |
| `matching.likes` | `{}` | `{likedUserIds, incomingUserIds, blockedUserIds, passedUserIds, savedNames}` |
| `matching.like`, `matching.pass` | `{peerId}` | `{isMatch, matchId, conversationId}` |
| `matching.list` | `{}` | `{matchId, peerId, matchedAt, displayName}[]` |
| `matching.unmatch`, `matching.block`, `matching.unblock` | `{peerId}` | результат действия |
| `chat.list` | `{}` | `{id, userA, userB, sequence, createdAt}[]` |
| `chat.create` | `{peerId}` | диалог (только с активным мэтчем) |
| `chat.history` | `{conversationId, before?, after?, limit}` | `{id, conversationId, senderId, clientMessageId, sequence, body, createdAt}[]` (без `before`/`after` — от новых к старым) |
| `chat.send` | `{conversationId, clientMessageId, body ≤ 4000}` | сохранённое сообщение; повтор с тем же `clientMessageId` идемпотентен |
| `chat.read` | `{conversationId, sequence}` | `null` |
| `chat.reads` | `{conversationId}` | `{conversationId, userId, sequence}[]` |
| `tarot.draw` | `{conversationId, question? ≤ 300}` | `{readingId, conversationId, cards:[{userId, name, reversed, profileSummary}], interpretation, generatedByAi, createdAt}` |
| `compatibility.peer` | `{peerId}` | тот же отчёт, что у HTTP `/api/compatibility/with/{peerId}` |
| `recommendations.daily` | `{date?}` | ежедневные рекомендации по существующим мэтчам (если модуль включён) |

События сервера: `chat.message.sent` (`{eventId, message}` обоим участникам), `matching.created` (`{matchId, peerId, conversationId}`), `matching.ended` (`{matchId, peerId}`).

## Чего пока нет на сервере

- Загрузки файлов: фото задаются HTTPS-ссылками или путями `/images/...`.
- Онлайн-оплаты и подписки (`/api/payments`); фронт показывает заглушку «Скоро».
- Восстановления пароля, удаления аккаунта, уведомлений.
- Событий набора текста и мгновенных событий прочтения: фронт получает позиции чтения через `chat.reads`.
