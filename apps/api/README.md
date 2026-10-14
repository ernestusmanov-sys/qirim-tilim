# api

NestJS-сервис (07-repo-infra.md). Сейчас реализован этап 2, шаг 2: вход сотрудников и очередь
редактора (`docs/architecture/13-stage2-plan.md`). Контракт — `docs/architecture/02-api-contract.yaml`
(копия в `packages/contracts/api-v0.yaml`).

## Запуск локально

```
npm install
npm run migrate:up                 # db/migrations → база из DATABASE_URL (совместим с import-worker)
npm run dev:keys                   # dev-пара RS256 в <repo>/secrets (в .gitignore)
QIRIM_PASSWORD=... npm run user:create -- --email editor@example.org --role editor --name "Имя"
npm run start:dev                  # http://localhost:3000
```

Переменные: `DATABASE_URL` (по умолчанию из `infra/.env.example`), `JWT_PRIVATE_KEY_PATH`,
`JWT_PUBLIC_KEY_PATH`, `ACCESS_TOKEN_TTL_MIN` (20), `API_PORT` (3000), `ADMIN_ORIGIN`
(адрес админки для CORS, по умолчанию `http://localhost:3001`), `REFRESH_TOKEN_TTL_DAYS` (30),
`REFRESH_COOKIE_SAMESITE` (`strict`; `none` — если админка и API на разных сайтах),
`REFRESH_COOKIE_SECURE` (по умолчанию — в production и при `SameSite=None`). Устройство токенов —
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
