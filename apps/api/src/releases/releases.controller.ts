import { Body, Controller, Get, Inject, Param, ParseIntPipe, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { ReleasesService } from "./releases.service";

type AuthedRequest = Request & { actor: Actor };
const PublishIn = z.object({ note: z.string().trim().max(2000).nullish().transform((v) => v || null) });

/** Публикация курса (этап 4, шаг 4): предпросмотр — всем сотрудникам, публикация — только владельцу. */
@Controller("admin/releases")
@UseGuards(AuthGuard)
export class ReleasesController {
  constructor(@Inject(ReleasesService) private readonly releases: ReleasesService) {}

  @Get()
  @Roles(...REVIEW_READ)
  list() {
    return this.releases.list();
  }

  @Get("preview")
  @Roles(...REVIEW_READ)
  preview() {
    return this.releases.preview();
  }

  @Get(":version")
  @Roles(...REVIEW_READ)
  get(@Param("version", ParseIntPipe) version: number) {
    return this.releases.get(version);
  }

  @Post()
  @Roles("owner")
  publish(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.releases.publish(parse(PublishIn, body ?? {}).note, req.actor);
  }
}
