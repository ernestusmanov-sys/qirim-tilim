import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { ApproveImportIn, SourceLegalIn } from "./sources.schemas";
import { SourcesService } from "./sources.service";

type AuthedRequest = Request & { actor: Actor };

/** «Источники» и режим «Источник» (этап 3, шаг 2). Записи источников только читаются (правило 5). */
@Controller("admin")
@UseGuards(AuthGuard)
export class SourcesController {
  constructor(@Inject(SourcesService) private readonly sources: SourcesService) {}

  @Get("sources")
  @Roles(...REVIEW_READ)
  list() {
    return this.sources.list();
  }

  /** Юридические сведения — только владелец (и барьером в БД, 0013). */
  @Put("sources/:id/legal")
  @Roles("owner")
  legal(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.sources.updateLegal(id, parse(SourceLegalIn, body), req.actor);
  }

  /** Утвердить импорт источника владельца целиком (0029; решение владельца 2026-10-18). Только владелец. */
  @Post("sources/:id/approve-import")
  @Roles("owner")
  @HttpCode(200)
  approveImport(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.sources.approveImport(id, parse(ApproveImportIn, body), req.actor);
  }

  @Get("source-entries/:id")
  @Roles(...REVIEW_READ)
  entry(@Param("id", ParseUUIDPipe) id: string) {
    return this.sources.entry(id);
  }
}
