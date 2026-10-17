import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { LibraryService, MATERIALS } from "./library.service";

type AuthedRequest = Request & { actor: Actor };

const ListQuery = z.object({
  material: z.enum(Object.keys(MATERIALS) as [keyof typeof MATERIALS, ...Array<keyof typeof MATERIALS>]).optional(),
  type: z.string().trim().max(40).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});
const InsertIn = z.object({
  lesson_id: z.string().uuid(),
  as: z.enum(["example", "table", "dialogue", "reading", "find_error"]),
  position: z.number().int().min(0).max(1000).optional(),
});

/** Библиотека материалов (этап 4, шаг 3): только чтение + вставка в урок. */
@Controller("admin/library")
@UseGuards(AuthGuard)
export class LibraryController {
  constructor(@Inject(LibraryService) private readonly library: LibraryService) {}

  @Get("summary")
  @Roles(...REVIEW_READ)
  summary() {
    return this.library.summary();
  }

  @Get()
  @Roles(...REVIEW_READ)
  list(@Query() query: unknown) {
    return this.library.list(parse(ListQuery, query));
  }

  @Get(":id")
  @Roles(...REVIEW_READ)
  get(@Param("id", ParseUUIDPipe) id: string) {
    return this.library.get(id);
  }

  @Post(":id/insert")
  @Roles(...CONTENT_WRITE)
  insert(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(InsertIn, body);
    return this.library.insert(id, b.lesson_id, b.as, b.position, req.actor);
  }
}
