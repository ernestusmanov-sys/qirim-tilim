# api

NestJS-сервис (07-repo-infra.md). Сейчас реализован этап 2, шаг 2: вход сотрудников и очередь
редактора (`docs/architecture/13-stage2-plan.md`). Контракт — `docs/architecture/02-api-contract.yaml`
(копия в `packages/contracts/api-v0.yaml`).

## Запуск локально

```
# один раз на кластер, от суперпользователя: роли qirim_api / qirim_ai (пароль — свой)
psql -U postgres -v api_password=qirim_api_dev_only -v owner=qirim -f ../../infra/db/roles.sql
npm install
npm run migrate:up                 # db/migrations → база из DATABASE_URL (владелец; совместим с import-worker)
npm run dev:keys                   # dev-пара RS256 в <repo>/secrets (в .gitignore)
QIRIM_PASSWORD=... npm run user:create -- --email editor@example.org --role editor --name "Имя"
npm run start:dev                  # http://localhost:3000
```

Переменные: `API_DATABASE_URL` — подключение **самого API**, роль `qirim_api` (по умолчанию
`postgres://qirim_api:qirim_api_dev_only@localhost:5432/qirim_tilim`); `DATABASE_URL` — владелец
схем, только для `migrate:up` и `user:create` — API его не читает, чтобы при забытой переменной
не работать с правами владельца. Остальные: `JWT_PRIVATE_KEY_PATH`,
`JWT_PUBLIC_KEY_PATH`, `ACCESS_TOKEN_TTL_MIN` (20), `API_PORT` (3000), `ADMIN_ORIGIN`
(адрес админки для CORS, по умолчанию `http://localhost:3001`), `REFRESH_TOKEN_TTL_DAYS` (30),
`REFRESH_COOKIE_SAMESITE` (`strict`; `none` — если админка и API на разных сайтах),
`REFRESH_COOKIE_SECURE` (по умолчанию — в production и при `SameSite=None`). `MEDIA_DIR` — папка файлов медиа
(локальное хранилище; по умолчанию `var/media` в корне репозитория, в .gitignore; S3 — позже, решение 14). Устройство токенов —
`docs/architecture/05-security.md`, «Аутентификация».

## Проверки

```
npm run typecheck && npm run lint
DATABASE_URL=postgres://qirim:...@localhost:5432/qirim_tilim_test npm test
```

Тесты интеграционные: сами применяют миграции и подкладывают данные, поэтому база обязана
называться `*_test` — иначе тесты откажутся работать, чтобы не стереть рабочие данные.

## Соглашение: явный `@Inject` в конструкторах

`npm run start:dev` работает через `tsx` (esbuild), а esbuild не генерирует метаданные
декораторов. Без явного `@Inject(Класс)` NestJS не внедрит зависимость и в рантайме будет
`undefined` (в тестах через ts-jest этого не видно). Поэтому каждый параметр конструктора —
с `@Inject(...)`.

## Эндпоинты этапа 2

| Метод | Путь | Кто |
|---|---|---|
| POST | `/auth/staff/login` | сотрудник (ученик — 401); refresh-токен — в httpOnly-cookie |
| POST | `/auth/refresh` | по refresh-токену из cookie (+ заголовок `x-qirim-csrf: 1`) или из тела |
| POST | `/auth/logout` | то же; всегда 204 |
| GET | `/admin/review/summary` | owner, editor, reviewer, author, analyst |
| GET | `/admin/review/groups` | то же |
| GET | `/admin/review/groups/{id}` | то же |
| POST | `/admin/review/groups/{id}/decision` | owner, editor, reviewer |
| POST | `/admin/review/batch-confirm` | owner, editor, reviewer |
| GET | `/admin/lexemes?q=` | owner, editor, reviewer, author, analyst |
| GET | `/health` | все |

## Эндпоинты приложения ученика (этап 6)

Вход ученика отдельный от входа сотрудника (решение 7): у токена `aud = learner`, админка такой
токен не принимает, приложение — токен сотрудника. Приложение работает без сети: скачивает релиз и
словарный пакет, проверяет ответы на устройстве (`packages/answer-check`), шлёт события в
`/sync/push`, производное состояние (SRS, прогресс, XP) получает из `/sync/pull`
(`docs/architecture/04-offline-sync.md`, `18-stage6-plan.md`).

| Метод | Путь | Что |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | регистрация и вход ученика; refresh-токен — в теле |
| GET / PATCH / DELETE | `/me` | профиль; удаление аккаунта — с паролем, удаляет все данные ученика |
| GET | `/learn/course`, `/learn/releases/:version` | номер последнего релиза и снимок целиком |
| GET | `/learn/dictionary` | словарный пакет (только утверждённое), ETag → 304 |
| POST | `/sync/push` | до 500 событий: `answer`, `progress`, `favorite`, `study`, `setting` |
| GET | `/sync/pull` | настройки, SRS, прогресс, избранное, XP и серия, достижения |
| GET | `/app/version` | последняя и минимальная версия APK, ссылка (`APP_*` в окружении) |

Общие пакеты (`packages/answer-check`, `packages/srs`) собираются `tsc` этого приложения при
`npm install` и перед `typecheck` / `build` / `start:dev`; тесты берут их исходники.
