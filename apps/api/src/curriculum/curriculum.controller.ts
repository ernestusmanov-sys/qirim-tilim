import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { AddIn, ApproveIn, CandidatesQuery, PatchIn, WordsQuery } from "./curriculum.schemas";
import { CurriculumService } from "./curriculum.service";

type AuthedRequest = Request & { actor: Actor };

/** «Программа» — слова по ступеням (20-curriculum-plan.md). Утверждает только владелец. */
@Controller("admin/curriculum")
@UseGuards(AuthGuard)
export class CurriculumController {
  constructor(@Inject(CurriculumService) private readonly curriculum: CurriculumService) {}

  @Get("summary")
  @Roles(...REVIEW_READ)
  summary() {
    return this.curriculum.summary();
  }

  @Get("words")
  @Roles(...REVIEW_READ)
  words(@Query() query: unknown) {
    return this.curriculum.words(parse(WordsQuery, query));
  }

  @Get("candidates")
  @Roles(...REVIEW_READ)
  candidates(@Query() query: unknown) {
    return this.curriculum.candidates(parse(CandidatesQuery, query));
  }

  @Post("words")
  @Roles(...CONTENT_WRITE)
  add(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.curriculum.add(parse(AddIn, body), req.actor);
  }

  @Patch("words/:id")
  @Roles(...CONTENT_WRITE)
  patch(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.curriculum.patch(id, parse(PatchIn, body), req.actor);
  }

  /** Заготовки уроков ступени из утверждённого списка — черновики для автора. */
  @Post("tiers/:tier/lesson-drafts")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  lessonDrafts(@Param("tier", ParseIntPipe) tier: number, @Req() req: AuthedRequest) {
    return this.curriculum.lessonDrafts(tier, req.actor);
  }

  @Post("approve")
  @Roles("owner")
  @HttpCode(200)
  approve(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.curriculum.approve(parse(ApproveIn, body).ids, req.actor);
  }
}
