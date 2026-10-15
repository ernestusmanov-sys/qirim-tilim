import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { DICT_APPROVE, DICT_EDIT, DICT_VERIFY, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { BatchApproveIn, DictListQuery, EditIn, ReviewIn } from "./dictionary.schemas";
import { DictionaryService } from "./dictionary.service";

type AuthedRequest = Request & { actor: Actor };

/** «Словарь» — проверка и утверждение слов (этап 3, шаг 1; решения владельца 2026-10-15). */
@Controller("admin/dictionary")
@UseGuards(AuthGuard)
export class DictionaryController {
  constructor(@Inject(DictionaryService) private readonly dict: DictionaryService) {}

  @Get("summary")
  @Roles(...REVIEW_READ)
  summary() {
    return this.dict.summary();
  }

  @Get("lexemes")
  @Roles(...REVIEW_READ)
  list(@Query() query: unknown) {
    return this.dict.list(parse(DictListQuery, query));
  }

  @Get("lexemes/:id")
  @Roles(...REVIEW_READ)
  get(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    return this.dict.get(id, req.actor);
  }

  /** verify / return — проверяющий (и владелец); approve — только владелец. Сервис проверяет по действию. */
  @Post("lexemes/:id/review")
  @Roles(...DICT_VERIFY)
  @HttpCode(200)
  review(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.dict.review(id, parse(ReviewIn, body), req.actor);
  }

  /** Правка слова (шаг 1б) — редактор и владелец; слово снова ждёт проверяющего. */
  @Put("lexemes/:id")
  @Roles(...DICT_EDIT)
  edit(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.dict.edit(id, parse(EditIn, body), req.actor);
  }

  @Post("batch-approve")
  @Roles(...DICT_APPROVE)
  @HttpCode(200)
  batch(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.dict.batchApprove(parse(BatchApproveIn, body).lexeme_ids, req.actor);
  }
}
