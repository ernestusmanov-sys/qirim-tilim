# apps/mobile — приложение ученика (этап 6)

React Native + Expo (SDK 58), expo-router, без сети до 24 часов (решение 12). План —
`docs/architecture/18-stage6-plan.md`; синхронизация — `docs/architecture/04-offline-sync.md`.

## Как устроено

- `src/app/` — экраны (expo-router): вход, главный экран. Курс, уроки, словарь, повторение — шаги 4–6.
- `src/lib/db.ts` — SQLite на устройстве: снимки релизов, словарный пакет, очередь событий, состояние с сервера.
- `src/lib/api.ts` — API с входом ученика: access-токен в памяти, refresh — в Android Keystore (expo-secure-store).
- `src/lib/sync.ts` — очередь событий (`client_event_id`, время действия) и синхронизация: push пачками →
  pull → релиз курса → словарь (ETag).
- Проверка ответа и SRS — общие пакеты `packages/answer-check`, `packages/srs` (исходники, через поле
  `react-native` и `metro.config.js`); тот же код работает на сервере.
- `android/` не коммитится: его генерирует `npx expo prebuild` (подпись вписывает `plugins/with-release-signing.js`).

## Запуск и проверка

```
npm install
npm run typecheck
npx expo export --platform android     # проверить, что JS собирается
```

APK собирается в GitHub Actions (`.github/workflows/android-apk.yml`) — Android SDK и Java на машине не нужны.
Готовый APK — в артефактах запуска «Android APK». Адрес API — переменная репозитория `QT_API_URL` (только
https); адрес можно поменять на экране входа («Адрес сервера»). Тестовая сборка — переменная
`QT_ALLOW_HTTP=1`: разрешён http, по умолчанию `http://10.0.2.2:3000` (эмулятор → компьютер), APK называется
`…-test.apk`. Обычная сборка ходит только по https.

## Ключ подписи — беречь

`secrets/android/qirim-tilim-release.p12` и пароль в `secrets/android/keystore.env` (вне git; копия — в
секретах GitHub). **Потеря ключа = ученики не смогут обновить приложение поверх установленного** —
придётся удалять и ставить заново, теряя то, что не успело синхронизироваться. Сделайте резервную копию
папки `secrets/android` в надёжном месте. Отпечаток сертификата — `cert-sha256.txt`.

HTTP без шифрования включается только в тестовой сборке (`app.config.js`, `QT_ALLOW_HTTP`).
