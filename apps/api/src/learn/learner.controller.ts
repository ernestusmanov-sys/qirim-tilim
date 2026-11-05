import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { verify } from "@node-rs/argon2";
import type { Request, Response } from "express";
import { z } from "zod";
import { changePassword, PasswordChange } from "../auth/auth.controller";
import { AllowPendingPassword } from "../auth/auth.guard";
import { LearnerGuard, LearnerRequest } from "../auth/learner.guard";
import { rateLimit } from "../auth/rate-limit";
import { DbService } from "../db/db.service";
import { parse } from "../validation";
import { LearnContentService } from "./content.service";
import { DictionaryPackages } from "./dictionary-packages.service";
import { PushBody, SyncEvent } from "./sync.schemas";
import { SyncService } from "./sync.service";

const ProfilePatch = z.object({ display_name: z.string().trim().min(1, "Нужно имя").max(100) });
const DeleteMe = z.object({ password: z.string().min(1).max(200) });

/** Профиль ученика (раздел 50 ТЗ): имя, почта; удаление аккаунта — с паролем, удаляет все данные ученика. */
@Controller("me")
@UseGuards(LearnerGuard)
export class MeController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  @Get()
  @AllowPendingPassword()
  async get(@Req() req: LearnerRequest) {
    const [u] = await this.db.query(
      "SELECT id, email, display_name, created_at, must_change_password FROM learn.users WHERE id = $1", [req.learner.id]);
    return u;
  }

  /** Смена пароля — и временного, выданного в админке (0034): до неё приложение пускает только сюда. */
  @Post("password")
  @HttpCode(204)
  @AllowPendingPassword()
  async password(@Body() body: unknown, @Req() req: LearnerRequest) {
    rateLimit(req, "change-password", undefined, req.learner.id);
    const { current_password, new_password } = parse(PasswordChange, body);
    await changePassword(this.db, req.learner.id, current_password, new_password, req.learner.sid);
  }

  @Patch()
  async patch(@Body() body: unknown, @Req() req: LearnerRequest) {
    const { display_name } = parse(ProfilePatch, body);
    const [u] = await this.db.query(
      "UPDATE learn.users SET display_name = $2 WHERE id = $1 RETURNING id, email, display_name, created_at", [req.learner.id, display_name]);
    return u;
  }

  /** Удаление аккаунта: ученик и всё его (события, SRS, прогресс, входы) — каскадом (миграция 0023). */
  @Delete()
  @HttpCode(204)
  async remove(@Body() body: unknown, @Req() req: LearnerRequest) {
    // Подбор пароля по украденному access-токену — лимит на аккаунт (ревью безопасности e9bbe3d).
    rateLimit(req, "delete-me", undefined, req.learner.id);
    const { password } = parse(DeleteMe, body ?? {});
    const [u] = await this.db.query<{ password_hash: string | null }>("SELECT password_hash FROM learn.users WHERE id = $1", [req.learner.id]);
    if (!u?.password_hash || !(await verify(u.password_hash, password).catch(() => false))) {
      throw new UnauthorizedException("Неверный пароль");
    }
    await this.db.query("DELETE FROM learn.users WHERE id = $1", [req.learner.id]);
  }
}

/** Контент для приложения без сети (раздел 37 ТЗ): курс, релиз, словарь. */
@Controller("learn")
@UseGuards(LearnerGuard)
export class LearnContentController {
  constructor(
    @Inject(LearnContentService) private readonly content: LearnContentService,
    @Inject(DictionaryPackages) private readonly packages: DictionaryPackages,
  ) {}

  @Get("course")
  course() {
    return this.content.course();
  }

  @Get("releases/:version")
  release(@Param("version", ParseIntPipe) version: number) {
    return this.content.release(version);
  }

  /** Словарный пакет — уже собранный (0025). Версия — в ETag: та же версия у приложения → 304 без тела. */
  @Get("dictionary")
  async dictionary(@Req() req: Request, @Res() res: Response) {
    const body = await this.packages.current();
    const etag = `"${body.version}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("Vary", "Accept-Encoding");
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
      res.setHeader("Content-Encoding", "gzip");
      res.end(body.gzip);
    } else {
      res.end(await this.packages.json(body));
    }
  }

  /**
   * Тот же словарь готовой базой SQLite (0033): телефон не разбирает JSON, а переносит строки одним
   * INSERT … SELECT. Отдаётся только сжатым (Content-Encoding: gzip — сеть телефона распаковывает сама).
   * 404 — пакет ещё без базы (собран до 0033): приложение берёт JSON.
   */
  @Get("dictionary.sqlite")
  async dictionarySqlite(@Req() req: Request, @Res() res: Response) {
    const body = await this.packages.sqlite();
    if (!body) {
      res.status(404).json({ statusCode: 404, message: "Словарь базой ещё не собран" });
      return;
    }
    const etag = `"${body.version}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("Vary", "Accept-Encoding");
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader("Content-Type", "application/vnd.sqlite3");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Length", String(body.gzip.length));
    res.end(body.gzip);
  }
}

/** Синхронизация событий ученика (`04-offline-sync.md`). */
@Controller("sync")
@UseGuards(LearnerGuard)
export class SyncController {
  constructor(@Inject(SyncService) private readonly sync: SyncService) {}

  @Post("push")
  @HttpCode(200)
  push(@Body() body: unknown, @Req() req: LearnerRequest) {
    const { events, app_version } = parse(PushBody, body);
    const checked = events.map((raw) => {
      const r = SyncEvent.safeParse(raw);
      return r.success ? { raw, parsed: r.data } : { raw, parsed: null, error: r.error.issues[0]?.message ?? "invalid" };
    });
    return this.sync.push(req.learner, checked, app_version);
  }

  @Get("pull")
  pull(@Req() req: LearnerRequest) {
    return this.sync.pull(req.learner);
  }
}

/**
 * Обновление приложения (решение 15: прямой APK с нашего сервера). Без входа: приложение спрашивает
 * и до входа. Версии и ссылка — из окружения: выкладка нового APK не требует нового кода.
 */
@Controller("app")
export class AppVersionController {
  @Get("version")
  version() {
    return {
      latest: process.env.APP_LATEST_VERSION || null,
      min_supported: process.env.APP_MIN_VERSION || null,
      apk_url: process.env.APP_APK_URL || null,
    };
  }
}
