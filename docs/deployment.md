# Запуск Fate с backend

Frontend обращается к `/api/`, `/auth/` и WebSocket `/ws` на том же адресе, с которого открыт сайт. Nginx передаёт их контейнеру `api:8080`. В браузере нет адресов PostgreSQL или Docker-сервисов.

## Вариант 1. Локальный Compose из frontend-репозитория

Нужны Git, Node.js и Docker с Compose v2.

```bash
node integration/prepare.mjs
docker compose --env-file .tmp/runtime/compose.env -f compose.integration.yaml up --build -d
docker compose --env-file .tmp/runtime/compose.env -f compose.integration.yaml ps
```

Откройте <http://127.0.0.1:8080>. Зарегистрируйте два аккаунта и заполните анкеты. `integration/prepare.mjs` скачивает backend из ветки `feat/frontend-contracts` (можно переопределить `BACKEND_REF`) в `.tmp/runtime/backend` и создаёт `.tmp/runtime/compose.env` с локальными секретами.

`.tmp/runtime/` исключён из Git. Порт меняется через `WEB_PORT`. Не удаляйте секреты при сохранённой базе.

## Вариант 2. Репозиторий DevOps

```bash
git clone https://github.com/Perry-Utkonos/Perry-Utkonos-devops.git
cd Perry-Utkonos-devops
bash scripts/prepare_sources.sh
python3 scripts/init_env.py
sudo docker compose up --build -d
```

DevOps-скрипт скачивает frontend из ветки `feat/perry-api-integration` и backend из `feat/frontend-contracts` (или коммиты из `FRONTEND_REF`/`BACKEND_REF`). В составе только `postgres`, `api`, `web`; Redis не нужен.

## Как всё связано

Nginx принимает запросы на `127.0.0.1:${WEB_PORT:-8080}` и проксирует:

- `/api/` и `/auth/` — в `api:8080`;
- `/ws` — в `api:8080` с поддержкой Upgrade и `Host $http_host` (API сверяет Origin с Host);
- остальное — статика React с fallback на `/index.html`.

API применяет SQL-схемы при старте (`Database__ApplySchema=true`) и проверяет PostgreSQL через `/api/health`. Включены `Auth`, `Chat`, `Social`; `Scrapper` и `Recommendations` для показа выключены. Наружу открыт только web-порт; PostgreSQL и API доступны внутри сети Compose.

## Управление и диагностика

```bash
docker compose ps
docker compose logs --tail=100 api web
docker compose down
```

`down` сохраняет данные в volume; `down -v` удаляет базу. Если `web` не становится `healthy`, смотрите журнал `api`: при первом старте он создаёт схемы PostgreSQL. Nginx не пишет query-параметры в access log и отключает подробный error log для `/ws`, чтобы JWT из `access_token` не попадал в журналы.

## Разработка frontend вне Docker

Оставьте backend-стек работающим, затем:

```bash
npm ci
npm run dev
```

Vite проксирует `/api/`, `/auth/` и `/ws` в `API_PROXY_TARGET` (по умолчанию `http://127.0.0.1:7000` — порт локального запуска API без Docker). Для `/ws` сохраняется исходный Host, чтобы проверка Origin в API проходила. В Docker адреса относительные и обрабатываются Nginx.

## Проверка

- `npm run build` — TypeScript и production-сборка.
- `npm test` — 30 модульных проверок клиента, демо и интерфейса.
- `FATE_TEST_API=http://127.0.0.1:8080/api npm run test:integration` — живой сценарий: регистрация, анкеты, совместимость, взаимный лайк, чат через WebSocket, Таро.
