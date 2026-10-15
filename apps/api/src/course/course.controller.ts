import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import {
  LessonIn, LessonPatch, MoveLessonIn, MoveSectionIn, MoveTopicIn, RenameIn, SectionIn, TopicIn, TopicPatch,
} from "./course.schemas";
import { CourseService } from "./course.service";

type AuthedRequest = Request & { actor: Actor };
const Id = new ParseUUIDPipe();

/** «Курс» (этап 4, шаг 1): дерево курса и его правка. Пишут автор, редактор, владелец. */
@Controller("admin/course")
@UseGuards(AuthGuard)
export class CourseController {
  constructor(@Inject(CourseService) private readonly course: CourseService) {}

  @Get()
  @Roles(...REVIEW_READ)
  tree() {
    return this.course.tree();
  }

  // ---------------------------------------------------------------- разделы
  @Post("sections")
  @Roles(...CONTENT_WRITE)
  createSection(@Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(SectionIn, body);
    return this.course.createSection(b.level_id, b.title, req.actor);
  }

  @Patch("sections/:id")
  @Roles(...CONTENT_WRITE)
  renameSection(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.course.renameSection(id, parse(RenameIn, body).title, req.actor);
  }

  @Post("sections/:id/move")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  moveSection(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.course.moveSection(id, parse(MoveSectionIn, body).position, req.actor);
  }

  @Delete("sections/:id")
  @Roles(...CONTENT_WRITE)
  deleteSection(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.course.deleteSection(id, req.actor);
  }

  // ---------------------------------------------------------------- темы
  @Post("topics")
  @Roles(...CONTENT_WRITE)
  createTopic(@Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(TopicIn, body);
    return this.course.createTopic(b.section_id, b.title, b.goal, req.actor);
  }

  @Patch("topics/:id")
  @Roles(...CONTENT_WRITE)
  patchTopic(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.course.patchTopic(id, parse(TopicPatch, body), req.actor);
  }

  @Post("topics/:id/move")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  moveTopic(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(MoveTopicIn, body);
    return this.course.moveTopic(id, b.section_id, b.position, req.actor);
  }

  @Delete("topics/:id")
  @Roles(...CONTENT_WRITE)
  deleteTopic(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.course.deleteTopic(id, req.actor);
  }

  // ---------------------------------------------------------------- уроки
  @Post("lessons")
  @Roles(...CONTENT_WRITE)
  createLesson(@Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(LessonIn, body);
    return this.course.createLesson(b.topic_id, b.title, b.goal, req.actor);
  }

  @Patch("lessons/:id")
  @Roles(...CONTENT_WRITE)
  patchLesson(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.course.patchLesson(id, parse(LessonPatch, body), req.actor);
  }

  @Post("lessons/:id/move")
  @Roles(...CONTENT_WRITE)
  @HttpCode(200)
  moveLesson(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(MoveLessonIn, body);
    return this.course.moveLesson(id, b.topic_id, b.position, req.actor);
  }

  @Post("lessons/:id/copy")
  @Roles(...CONTENT_WRITE)
  copyLesson(@Param("id", Id) id: string, @Req() req: AuthedRequest) {
    return this.course.copyLesson(id, req.actor);
  }
}
