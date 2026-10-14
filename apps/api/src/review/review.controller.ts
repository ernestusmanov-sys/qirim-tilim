import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { REVIEW_DECIDE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { BatchIn, DecisionIn, ListQuery } from "./review.schemas";
import { ReviewService } from "./review.service";

type AuthedRequest = Request & { actor: Actor };

/** Очередь редактора (13-stage2-plan.md). Права — 05-security.md, матрица. */
@Controller("admin")
@UseGuards(AuthGuard)
export class ReviewController {
  constructor(@Inject(ReviewService) private readonly review: ReviewService) {}

  @Get("review/summary")
  @Roles(...REVIEW_READ)
  summary() {
    return this.review.summary();
  }

  @Get("review/groups")
  @Roles(...REVIEW_READ)
  list(@Query() query: unknown) {
    return this.review.list(parse(ListQuery, query));
  }

  @Get("review/groups/:id")
  @Roles(...REVIEW_READ)
  get(@Param("id", ParseUUIDPipe) id: string) {
    return this.review.get(id);
  }

  @Post("review/groups/:id/decision")
  @Roles(...REVIEW_DECIDE)
  @HttpCode(200)
  decide(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.review.decide(id, parse(DecisionIn, body), req.actor);
  }

  @Post("review/batch-confirm")
  @Roles(...REVIEW_DECIDE)
  @HttpCode(200)
  batch(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.review.batchConfirm(parse(BatchIn, body).group_ids, req.actor);
  }

  @Get("lexemes")
  @Roles(...REVIEW_READ)
  searchLexemes(@Query("q") q = "") {
    return this.review.searchLexemes(String(q).slice(0, 100));
  }
}
