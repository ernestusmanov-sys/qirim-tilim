import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Админка (Next.js) работает на хосте отдельно (07-repo-infra.md) — разрешаем только её адрес.
  app.enableCors({ origin: (process.env.ADMIN_ORIGIN ?? "http://localhost:3001").split(","), credentials: false });
  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port);
  console.log(`API: http://localhost:${port}`);
}

bootstrap();
