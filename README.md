<p align="center">
  <img src="assets/telegram-avatar-ifly-chainsaw.jpg" alt="Raspil iFLY 2.0" width="112" height="112">
</p>

# Raspil iFLY 2.0

Telegram Mini App + бот для сбора участников на общий пакет iFLY. Продукт живет в Telegram: бот держит актуальную заявку внизу рабочего чата, Mini App собирает параметры участника, Supabase хранит состояние, Vercel принимает webhook и отдает интерфейс.

## Статус

| Часть | Значение |
| --- | --- |
| Production | `https://miniapp-lemon-beta.vercel.app` |
| Telegram webhook | `https://miniapp-lemon-beta.vercel.app/api/telegram/webhook` |
| Vercel project | `dans-projects-88262a42/miniapp` |
| Runtime | Next.js 16, React 19, Vercel Functions |
| Database | Supabase Postgres |
| Current Supabase MCP ref | `tiirclemghipqxrehrxe` |

Важно: root `.env` и старый Python/Docker-код оставлены как legacy. Production Mini App берет конфиг только из Vercel env.

## Что делает продукт

- Показывает в Telegram рабочем чате актуальный распил iFLY.
- Открывает Mini App по inline-кнопке.
- Дает выбрать точное время или диапазон времени от 1 до 10 часов.
- Считает цену пакета по ставке `10 500 BYN / 10ч`, то есть `1 050 BYN/ч`.
- Прибавляет `+50 BYN/ч`, если пользователю нужен шлем.
- Показывает экономию от самостоятельной покупки по `1 200 BYN/ч`; шлем не входит в экономию.
- Собирает распил при достижении минимум `10ч`.
- Ограничивает распил максимум `4` участниками.
- Разрешает итог больше `10ч`, если диапазоны или заявки так сложились.
- После успешного распила помогает создать отдельную группу обсуждения.
- В отдельной группе показывает закрытые данные iFLY: ФИО, телефон, email. В общий чат эти данные не выводятся.

## Архитектура

```mermaid
flowchart LR
  user["Telegram user"] --> group["Рабочий чат"]
  group --> bot["Telegram bot webhook"]
  user --> app["Telegram Mini App"]
  app --> api["Next.js API on Vercel"]
  bot --> api
  api --> db["Supabase Postgres"]
  api --> telegram["Telegram Bot API"]
  telegram --> group
  telegram --> dm["Личные сообщения"]
  telegram --> splitGroup["Группа распила"]
```

## Репозиторий

```text
.
├── miniapp/                    # Production приложение: Next.js + Telegram bot webhook
│   ├── app/                    # UI + API routes
│   ├── lib/server/ifly.ts      # Core domain, Telegram API, Supabase access
│   ├── public/instructions/    # Картинки инструкций для Telegram
│   └── vercel.json             # Vercel region + cron
├── supabase/migrations/        # SQL schema migrations
├── supabase/functions/         # Старый Supabase Edge Function эксперимент
├── src/                        # Legacy Python bot recovered from Docker image
├── assets/                     # Bot avatar/source assets
├── AGENTS.md                   # Operational notes for Codex
└── README.md                   # This document
```

Production source of truth: `miniapp/`.

## Основные сущности

| Таблица | Назначение |
| --- | --- |
| `ifly_chats` | Telegram-чаты, sticky-message id, служебное состояние группы |
| `ifly_launch_contexts` | Временные токены запуска Mini App из конкретного чата |
| `ifly_requests` | Заявки участников, pending/matched/cancelled, split token, discussion link |
| `ifly_user_profiles` | Приватные данные iFLY: ФИО, телефон, email |
| `ifly_bot_config` | Служебный конфиг, если нужен на уровне DB |

Состояние discussion-группы хранится в `ifly_chats.sticky_text` JSON-метой:

- `pending_split_token` - распил ждет выдачи боту admin rights.
- `discussion_split_token` - группа уже привязана к конкретному распилу.
- `discussion_message_id` - последнее сообщение "Обсуждение распила", которое надо удалять перед repost.
- `discussion_setup_claim_token` / `discussion_setup_claimed_at` - debounce от дублей Telegram events.
- `discussion_setup_completed_at` - setup завершен.

## Бизнес-правила

### Пакет

- Пакет считается собранным, когда сумма максимальных часов заявок `>= 10`.
- Участников не больше `4`.
- Итоговых часов может быть больше `10`.
- Если участник входит последним четвертым, его минимальное значение не может быть ниже недостающих часов.

### Точное время и диапазон

Mini App поддерживает два режима:

- `Точное` - один слайдер, `min_hours = max_hours`.
- `Диапазон` - double range slider, пользователь задает минимум и максимум.

При закрытии распила диапазоны распределяются так:

1. Берется сумма минимумов.
2. Target = `max(10, сумма минимумов)`.
3. Участникам с диапазоном добавляются часы до target, но не выше их max.
4. После match у каждого становится конкретное число часов.

Пример: `1ч` + `1-9ч` закрывает пакет как `1ч` + `9ч`; итоговая цена считается за `10ч`, а не за `2ч`.

### Цена

- База: `1 050 BYN/ч`.
- Шлем: `+50 BYN/ч`.
- Standard comparison: `1 200 BYN/ч`.
- Экономия = `(1 200 - 1 050) * часы`.
- Шлем не влияет на экономию.

### Срок времени

Купленное время можно отлетать в течение 6 месяцев. Это UI-подпись, не expiration заявки.

## Mini App flow

1. Пользователь нажимает inline-кнопку в Telegram.
2. Telegram передает `initData` и `start_param`.
3. API проверяет Telegram подпись через HMAC по `TELEGRAM_BOT_TOKEN`.
4. `start_param` мапится на `ifly_launch_contexts`.
5. Если контекст не найден, используется `ALLOWED_GROUP_ID`.
6. При первом действии Mini App проверяет, что бот может писать пользователю в личку.
7. Пользователь создает или редактирует заявку.
8. API обновляет DB и перерисовывает sticky-сообщение в рабочем чате.
9. Если пакет собран, заявки переходят в `matched`, получают `split_token`, участникам уходят личные сообщения.

## Bot flow

### Рабочий чат

Бот держит sticky-сообщение внизу чата:

- На каждое обычное сообщение в рабочем чате старый sticky удаляется.
- Новый sticky отправляется последним.
- Если заявок нет, текст: "Пока желающих нет..."
- Если заявки есть, выводятся участники и сколько еще нужно часов/людей.
- Inline-кнопка:
  - нет заявок: `Создать распил`;
  - есть заявки: `Открыть / Вписаться!`.

### Создание заявки

`POST /api/request`:

- валидирует Telegram user;
- проверяет право писать пользователю в личку;
- отменяет старую pending-заявку этого пользователя;
- создает новую pending-заявку;
- если пакет готов, вызывает match;
- обновляет sticky в Telegram.

### Успешный распил

Когда пакет собран:

1. Pending-заявки становятся `matched`.
2. Создается `split_token`.
3. В общий чат отправляется "Распил успешно создан" с никами и часами.
4. Участникам в личку отправляется summary.
5. Отдельным сообщением отправляется инструкция "Создайте группу".

Инструкция просит:

1. Создать группу.
2. Добавить `@raspiliflybot`.
3. Дать боту права администратора.

После выдачи прав бот сам найдет свежий распил и отправит приглашения.

### Discussion-группа

Первый участник, который добавил бота в группу и сделал его админом, закрепляет ссылку за распилом.

После admin rights бот:

- ищет последний свежий распил участника за последние 24 часа;
- если у последнего распила уже есть `discussion_link`, пишет "группа уже создана" и дает ссылку;
- если ссылки нет, создает invite link;
- сохраняет `discussion_link` в `ifly_requests`;
- меняет название группы на `Распил iFLY (#CODE) · 10ч`;
- отправляет личные приглашения всем участникам, кроме того, кто уже создал/открыл группу;
- пишет в группу "Обсуждение распила".

Если в группу входит новый участник:

- бот удаляет старое сообщение "Обсуждение распила";
- отправляет новое вниз чата;
- участник видит актуальные часы, суммы, шлем и данные iFLY.

Внутри discussion-группы бот показывает:

- участники;
- часы;
- цена;
- "Нужен шлем" / "Не нужен шлем";
- ФИО/телефон/email, если заполнены;
- список людей, которым нужно написать данные iFLY, если профиль пуст.

В общий рабочий чат приватные iFLY-данные не выводятся.

### Защита от второй группы

Если другой участник пытается создать новую группу для того же распила:

- бот проверяет последний свежий распил этого участника;
- если этот распил уже имеет `discussion_link`, новая группа не привязывается;
- бот пишет ссылку на уже созданную группу.

Если за 24 часа у пользователя несколько распилов, актуальным считается последний по `matched_at`.

## Команды бота

| Команда | Где | Что делает |
| --- | --- | --- |
| `/start` | личка | подтверждает, что бот может писать пользователю |
| `/cancel` | рабочий чат | отменяет pending-заявку пользователя |
| `/match` | рабочий чат | принудительно перерисовывает sticky |
| `/fake N` | рабочий чат | создает `N` fake pending-заявок для теста, `0` очищает fake |
| `/add CODE` | discussion-группа | вручную привязывает группу к распилу по коду |

Если пользователю нужно достать custom emoji id, можно отправить custom emoji или sticker в личку боту. Бот ответит списком `emoji = custom_emoji_id`.

## API

| Method | Path | Назначение |
| --- | --- | --- |
| `GET` | `/api/request` | полный Mini App state |
| `POST` | `/api/request` | создать/заменить заявку |
| `DELETE` | `/api/request` | отменить pending-заявку |
| `POST` | `/api/profile` | сохранить данные iFLY |
| `POST` | `/api/telegram/webhook` | Telegram webhook |
| `GET` | `/api/cron/expire-requests` | cron очистки expired заявок |
| `GET` | `/api/health` | healthcheck |

Mini App API требует header:

```http
Authorization: tma <telegram initData>
```

Telegram webhook проверяет:

```http
x-telegram-bot-api-secret-token: <WEBHOOK_SECRET>
```

Cron endpoint проверяет:

```http
Authorization: Bearer <CRON_SECRET>
```

## Runtime env

Production env живет в Vercel.

| Variable | Required | Назначение |
| --- | --- | --- |
| `SUPABASE_URL` | yes | Supabase project URL |
| `SUPABASE_ANON_KEY` | yes | Supabase anon key |
| `IFLY_APP_SECRET` | yes | Backend secret for RLS policies |
| `TELEGRAM_BOT_TOKEN` | yes | Telegram Bot API token |
| `ALLOWED_GROUP_ID` | yes | Основной рабочий чат |
| `WEBAPP_BASE_URL` | yes in local | Base URL Mini App; on Vercel can fallback to project URL |
| `WEBHOOK_SECRET` | recommended | Telegram webhook secret token |
| `CRON_SECRET` | yes for cron | Bearer token for cron endpoint |
| `BOT_USERNAME` | no | Default `raspiliflybot` |
| `MINIAPP_SHORT_NAME` | no | Telegram Mini App short name |
| `APP_TIMEZONE` | no | Default `Europe/Minsk` |
| `NEXT_PUBLIC_API_BASE_URL` | no | Browser API base, default `/api` |
| `NEXT_PUBLIC_BOT_USERNAME` | no | Browser bot username, default `raspiliflybot` |

Не коммитить реальные env values.

## Local development

```bash
cd miniapp
npm install
npm run dev
```

Для локального webhook нужен публичный HTTPS tunnel и Telegram `setWebhook`. Для обычной UI-разработки webhook можно не поднимать.

Production build:

```bash
cd miniapp
npm run build
```

## Deploy

Production deploy:

```bash
cd miniapp
npx vercel deploy . --prod -y
```

После deploy production alias должен указывать на:

```text
https://miniapp-lemon-beta.vercel.app
```

Healthcheck:

```bash
curl -sL https://miniapp-lemon-beta.vercel.app/api/health
```

Expected:

```json
{"ok":true}
```

## Supabase

Перед любым DB write проверить, что MCP подключен к migrated project:

```text
project_ref=tiirclemghipqxrehrxe
```

Не применять iFLY migrations к старому проекту:

```text
kbhsjquuppigidgpadlc
```

Минимальная sanity-проверка target DB:

- `public.ifly_chats`
- `public.ifly_requests`
- `public.ifly_launch_contexts`

Если MCP показывает только чужие таблицы, остановиться и исправить target.

DB changes:

1. Создать SQL migration в `supabase/migrations/`.
2. Проверить target project.
3. Применить migration.
4. Запустить advisors/security/performance, если менялась schema/RLS.

## Security notes

- Telegram Mini App auth основан на проверке `initData.hash`.
- `auth_date` старше 24 часов отклоняется.
- Supabase RLS закрывает таблицы через `IFLY_APP_SECRET`.
- iFLY profile data показывается только в discussion-группе конкретного распила.
- Webhook secret нужен, чтобы посторонние не дергали `/api/telegram/webhook`.
- Cron secret нужен, чтобы посторонние не дергали cleanup.

## UX notes

- Mini App использует Telegram/system theme.
- Переключатель темы в UI не показывается.
- Vertical swipes отключены через Telegram WebApp API, чтобы листание не закрывало Mini App.
- Нижняя навигация сделана как mobile app tab bar.
- Pull-to-refresh есть на странице "Мои заявки".
- Основная CTA закреплена внизу с price summary.
- Slider сделан через Radix UI Slider, без самописной drag-логики.

## Custom emoji

Используются Telegram custom emoji IDs:

| Назначение | Fallback | ID |
| --- | --- | --- |
| success | `✔️` | `5206607081334906820` |
| active split | `▶️` | `5264919878082509254` |
| create | `➕` | `5397916757333654639` |
| edit | `✏️` | `5395444784611480792` |
| green marker | `🟢` | `5416081784641168838` |
| group invite | `💬` | `5443038326535759644` |

Если Telegram не принимает custom emoji HTML, код падает обратно на fallback emoji.

## Repo quality standards

Новый код должен держать такие правила:

- Production path только через `miniapp/`.
- Business logic рядом с server API, сейчас это `miniapp/lib/server/ifly.ts`.
- DB schema changes только migration-first.
- Секреты только через Vercel/Supabase env.
- README обновлять вместе с изменением flows.
- Для user-facing Telegram text проверять HTML escaping.
- Для Telegram API side effects учитывать duplicate updates и retry.
- Для discussion-групп не делать rebinding, если `discussion_link` уже существует.
- Для UI не писать отдельную desktop-версию; Telegram Mini App = mobile-first.
- Перед deploy минимум `npm run build`.

## Legacy

`src/`, `Dockerfile`, `docker-compose.yml`, root `.env.example` относятся к восстановленному Python/Docker-боту. Это исторический слой, не production runtime.

Не использовать Docker/Colima как обязательную часть продукта. Production работает на Vercel + Supabase + Telegram webhook.
