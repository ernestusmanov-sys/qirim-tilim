import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { ExercisesService } from "./exercises.service";
import { EXERCISE_TYPES, ExerciseType } from "./types";

type AuthedRequest = Request & { actor: Actor };
const Id = new ParseUUIDPipe();

const CreateIn = z.object({
  exercise_type: z.enum(EXERCISE_TYPES as [string, ...string[]]),
  title: z.string().trim().max(200).default(""),
  config: z.unknown().optional(),                 // нет — пустая заготовка
  position: z.number().int().min(0).max(1000).optional(),
});
const PatchIn = z.object({ title: z.string().trim().max(200).optional(), config: z.unknown().optional() });
const CheckIn = z.object({
  answer: z.string().max(4000).optional(),
  choice: z.string().max(2000).optional(),
  index: z.number().int().min(0).max(500).optional(),
  pairs: z.array(z.tuple([z.string().max(2000), z.string().max(2000)])).max(20).optional(),
  answers: z.array(z.string().max(2000)).max(20).optional(),
});

/** Упражнения урока (этап 5, шаг 1). Пишут автор, редактор, владелец; смотрят и проверяют ответ — все сотрудники. */
@Controller("admin")
@UseGuards(AuthGuard)
export class ExercisesController {
  constructor(@Inject(ExercisesService) private readonly exercises: ExercisesService) {}

  @Get("lessons/:id/exercises")
  @Roles(...REVIEW_READ)
  list(@Param("id", Id) id: string) {
    return this.exercises.list(id);
  }

  @Post("lessons/:id/exercises")
  @Roles(...CONTENT_WRITE)
  create(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(CreateIn, body);
    return this.exercises.create(id, b.exercise_type as ExerciseType, b.config, b.title, b.position, req.actor);
  }

  @Post("lessons/:id/exercises/from-words")
  @Roles(...CONTENT_WRITE)
  fromWords(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.exercises.fromWords(id, req.actor);
  }

  @Get("exercises/:id")
  @Roles(...REVIEW_READ)
  get(@Param("id", Id) id: string) {
    return this.exercises.get(id);
  }

  @Patch("exercises/:id")
  @Roles(...CONTENT_WRITE)
  patch(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.exercises.patch(id, parse(PatchIn, body), req.actor);
  }

  @Delete("exercises/:id")
  @Roles(...CONTENT_WRITE)
  remove(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.exercises.remove(id, req.actor);
  }

  @Post("exercises/:id/check")
  @Roles(...REVIEW_READ)
  @HttpCode(200)
  check(@Param("id", Id) id: string, @Body() body: unknown) {
    return this.exercises.check(id, parse(CheckIn, body));
  }
}
