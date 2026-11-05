import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Actor, AuthGuard, Roles } from "../auth/auth.guard";
import { USERS_MANAGE_LEARNERS, USERS_OWNER, USERS_READ } from "../auth/roles";
import { parse } from "../validation";
import { BlockBody, DeleteLearnerBody, InviteBody, LearnersQuery, RoleBody, Uuid } from "./users.schemas";
import { UsersService } from "./users.service";

type Req = Request & { actor: Actor };

/**
 * «Пользователи» (этап 7, шаг 1). Права — решения владельца 2026-11-05: учеников видят owner, editor,
 * analyst, support; управляют учениками owner и support; сотрудниками и удалением — только owner.
 * Действия над конкретным аккаунтом дополнительно проверяет сервис (роль цели) и база (0034).
 */
@Controller("admin/users")
@UseGuards(AuthGuard)
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get("learners")
  @Roles(...USERS_READ)
  learners(@Query() query: unknown, @Req() req: Req) {
    return this.users.learners(req.actor, parse(LearnersQuery, query));
  }

  @Get("learners/:id")
  @Roles(...USERS_READ)
  learner(@Param("id") id: string, @Req() req: Req) {
    return this.users.learner(req.actor, parse(Uuid, id));
  }

  @Delete("learners/:id")
  @HttpCode(204)
  @Roles(...USERS_OWNER)
  async remove(@Param("id") id: string, @Body() body: unknown, @Req() req: Req) {
    await this.users.deleteLearner(req.actor, parse(Uuid, id), parse(DeleteLearnerBody, body ?? {}).confirm_email);
  }

  @Get("staff")
  @Roles(...USERS_OWNER)
  staff() {
    return this.users.staff();
  }

  @Get("staff/:id")
  @Roles(...USERS_OWNER)
  staffMember(@Param("id") id: string) {
    return this.users.staffMember(parse(Uuid, id));
  }

  @Post("staff")
  @Roles(...USERS_OWNER)
  invite(@Body() body: unknown, @Req() req: Req) {
    return this.users.invite(req.actor, parse(InviteBody, body));
  }

  @Patch("staff/:id/role")
  @HttpCode(204)
  @Roles(...USERS_OWNER)
  async role(@Param("id") id: string, @Body() body: unknown, @Req() req: Req) {
    await this.users.setRole(req.actor, parse(Uuid, id), parse(RoleBody, body).role);
  }

  // Действия над аккаунтом — ученика или сотрудника; кто над кем может — в UsersService.act.

  @Post(":id/block")
  @HttpCode(204)
  @Roles(...USERS_MANAGE_LEARNERS)
  async block(@Param("id") id: string, @Body() body: unknown, @Req() req: Req) {
    await this.users.block(req.actor, parse(Uuid, id), parse(BlockBody, body ?? {}).reason);
  }

  @Post(":id/unblock")
  @HttpCode(204)
  @Roles(...USERS_MANAGE_LEARNERS)
  async unblock(@Param("id") id: string, @Req() req: Req) {
    await this.users.unblock(req.actor, parse(Uuid, id));
  }

  @Post(":id/sign-out")
  @HttpCode(204)
  @Roles(...USERS_MANAGE_LEARNERS)
  async signOut(@Param("id") id: string, @Req() req: Req) {
    await this.users.signOutEverywhere(req.actor, parse(Uuid, id));
  }

  @Post(":id/temporary-password")
  @Roles(...USERS_MANAGE_LEARNERS)
  temporaryPassword(@Param("id") id: string, @Req() req: Req) {
    return this.users.temporaryPassword(req.actor, parse(Uuid, id));
  }
}
