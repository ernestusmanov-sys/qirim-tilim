import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { BlockType } from "./blocks";
import { GrammarService } from "./grammar.service";
import { AddBlockIn, GrammarIn, MoveBlockIn, NoteIn, PatchBlockIn, ReturnIn } from "./lessons.schemas";
import { LessonsService } from "./lessons.service";

type AuthedRequest = Request & { actor: Actor };
const Id = new ParseUUIDPipe();

/** Конструктор урока (этап 4, шаг 2): блоки урока. Пишут автор, редактор, владелец. */
@Controller("admin")
@UseGuards(AuthGuard)
export class LessonsController {
  constructor(
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(GrammarService) private readonly grammar: GrammarService,
  ) {}

  @Get("lessons/:id")
  @Roles(...REVIEW_READ)
  get(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.lessons.get(id, req.actor);
  }

  // ---------------------------------------------------------------- проверка урока (шаг 4)
  @Post("lessons/:id/submit")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  submit(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.lessons.submit(id, parse(NoteIn, body ?? {}).note ?? null, req.actor);
  }

  @Post("lessons/:id/approve")
  @Roles("owner", "reviewer")
  @HttpCode(200)
  approve(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.lessons.approve(id, parse(NoteIn, body ?? {}).note ?? null, req.actor);
  }

  @Post("lessons/:id/return")
  @Roles("owner", "reviewer")
  @HttpCode(200)
  sendBack(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.lessons.sendBack(id, parse(ReturnIn, body).note, req.actor);
  }

  @Post("lessons/:id/blocks")
  @Roles(...CONTENT_WRITE)
  addBlock(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(AddBlockIn, body);
    return this.lessons.addBlock(id, b.block_type as BlockType, b.props, b.position, req.actor);
  }

  @Patch("lesson-blocks/:id")
  @Roles(...CONTENT_WRITE)
  patchBlock(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.lessons.patchBlock(id, parse(PatchBlockIn, body).props, req.actor);
  }

  @Delete("lesson-blocks/:id")
  @Roles(...CONTENT_WRITE)
  deleteBlock(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.lessons.deleteBlock(id, req.actor);
  }

  @Post("lesson-blocks/:id/move")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  moveBlock(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.lessons.moveBlock(id, parse(MoveBlockIn, body).position, req.actor);
  }

  // ---------------------------------------------------------------- справочник грамматики
  @Get("grammar")
  @Roles(...REVIEW_READ)
  grammarList() {
    return this.grammar.list();
  }

  @Post("grammar")
  @Roles(...CONTENT_WRITE)
  grammarCreate(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.grammar.create(parse(GrammarIn, body), req.actor);
  }

  @Patch("grammar/:id")
  @Roles(...CONTENT_WRITE)
  grammarPatch(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.grammar.patch(id, parse(GrammarIn, body), req.actor);
  }
}
