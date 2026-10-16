import {
  Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { CONTENT_WRITE, REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { MediaLinkIn, MediaMetaIn } from "./media.schemas";
import { MediaService } from "./media.service";
import { MAX_BYTES } from "./storage";

type AuthedRequest = Request & { actor: Actor };
/** Что multer кладёт в файл (memoryStorage) — нужные поля. */
type UploadedMedia = { buffer: Buffer; originalname: string; size: number };
const Id = new ParseUUIDPipe();

/** Медиа для уроков (этап 4, шаг 5). Загружают автор, редактор, владелец. */
@Controller("admin/media")
@UseGuards(AuthGuard)
export class MediaController {
  constructor(@Inject(MediaService) private readonly media: MediaService) {}

  @Get()
  @Roles(...REVIEW_READ)
  list(@Query("kind") kind?: string) {
    return this.media.list(["image", "video", "audio"].includes(kind ?? "") ? kind : undefined);
  }

  @Get(":id")
  @Roles(...REVIEW_READ)
  get(@Param("id", Id) id: string) {
    return this.media.get(id);
  }

  /** multipart/form-data: file + поля сведений (origin, caption_ru, author, source_page, license, generator, generated_on). */
  @Post()
  @Roles(...CONTENT_WRITE)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_BYTES.video, files: 1 } }))
  upload(@UploadedFile() file: UploadedMedia | undefined, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.media.upload(file, parse(MediaMetaIn, body), req.actor);
  }

  @Post("link")
  @Roles(...CONTENT_WRITE)
  link(@Body() body: unknown, @Req() req: AuthedRequest) {
    const b = parse(MediaLinkIn, body);
    return this.media.link(b.external_url, b, req.actor);
  }

  @Patch(":id")
  @Roles(...CONTENT_WRITE)
  patch(@Param("id", Id) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.media.patch(id, parse(MediaMetaIn, body), req.actor);
  }

  @Get(":id/file")
  @Roles(...REVIEW_READ)
  async file(@Param("id", Id) id: string, @Res() res: Response) {
    const f = await this.media.file(id, false);
    res.set({ "Content-Type": f.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" }).send(f.data);
  }
}

/** Файлы, вошедшие в релиз, — для приложения ученика (этап 6), без входа. */
@Controller("media")
export class PublicMediaController {
  constructor(@Inject(MediaService) private readonly media: MediaService) {}

  @Get(":id")
  async file(@Param("id", Id) id: string, @Res() res: Response) {
    const f = await this.media.file(id, true);
    res.set({ "Content-Type": f.mime, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" }).send(f.data);
  }
}
