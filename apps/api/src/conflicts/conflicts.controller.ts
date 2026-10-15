import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { REVIEW_DECIDE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { ConflictListQuery, ResolveIn } from "./conflicts.schemas";
import { ConflictsService } from "./conflicts.service";

type AuthedRequest = Request & { actor: Actor };

/** «Расхождения» (этап 3, шаг 3): система находит по четырём правилам, решает человек (ТЗ, раздел 6). */
@Controller("admin/conflicts")
@UseGuards(AuthGuard)
export class ConflictsController {
  constructor(@Inject(ConflictsService) private readonly conflicts: ConflictsService) {}

  @Get("summary")
  @Roles(...REVIEW_READ)
  summary() {
    return this.conflicts.summary();
  }

  @Get()
  @Roles(...REVIEW_READ)
  list(@Query() query: unknown) {
    return this.conflicts.list(parse(ConflictListQuery, query));
  }

  @Get(":id")
  @Roles(...REVIEW_READ)
  get(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    return this.conflicts.get(id, req.actor);
  }

  @Post(":id/resolve")
  @Roles(...REVIEW_DECIDE)
  @HttpCode(200)
  resolve(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.conflicts.resolve(id, parse(ResolveIn, body), req.actor);
  }
}
