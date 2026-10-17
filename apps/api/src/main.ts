import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Пачка синхронизации — до 500 событий (learn/sync.schemas.ts): стандартных 100 КБ мало.
  app.useBodyParser("json", { limit: "2mb" });
  // За прокси (Render) адрес клиента для ограничения частоты входа — из X-Forwarded-For.
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  // Админка (Next.js) работает на хосте отдельно (07-repo-infra.md) — разрешаем только её адрес.
  // credentials: true — для httpOnly-cookie с refresh-токеном (auth.controller.ts). Безопасно только
  // со списком адресов, не с «*»: браузер отправит cookie лишь туда, куда пустит CORS.
  app.enableCors({ origin: (process.env.ADMIN_ORIGIN ?? "http://localhost:3001").split(","), credentials: true });
  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port);
  console.log(`API: http://localhost:${port}`);
}

bootstrap();
