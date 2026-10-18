import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Пачка синхронизации — до 500 событий (learn/sync.schemas.ts): стандартных 100 КБ мало.
  app.useBodyParser("json", { limit: "2mb" });
  // Адрес клиента для ограничения частоты входа (auth/rate-limit.ts): за прокси — из X-Forwarded-For.
  // TRUST_PROXY — сколько прокси перед API (0 — нет). В продакшене обязателен: без него за прокси все
  // клиенты получили бы адрес прокси и общий счётчик — один перебор блокировал бы вход всем.
  const proxies = process.env.TRUST_PROXY;
  if (process.env.NODE_ENV === "production" && (proxies === undefined || !/^\d+$/.test(proxies))) {
    throw new Error("TRUST_PROXY — число прокси перед API (0, если их нет) — обязателен в продакшене");
  }
  if (proxies && /^\d+$/.test(proxies)) app.set("trust proxy", Number(proxies));
  // Админка (Next.js) работает на хосте отдельно (07-repo-infra.md) — разрешаем только её адрес.
  // credentials: true — для httpOnly-cookie с refresh-токеном (auth.controller.ts). Безопасно только
  // со списком адресов, не с «*»: браузер отправит cookie лишь туда, куда пустит CORS.
  app.enableCors({ origin: (process.env.ADMIN_ORIGIN ?? "http://localhost:3001").split(","), credentials: true });
  // PORT задаёт хостинг (Render), API_PORT — локальная разработка.
  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3000);
  await app.listen(port);
  console.log(`API: http://localhost:${port}`);
}

bootstrap();
