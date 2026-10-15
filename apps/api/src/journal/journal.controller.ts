import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, Roles } from "../auth/auth.guard";
import { REVIEW_READ } from "../auth/roles";
import { parse } from "../validation";
import { JournalQuery } from "./journal.schemas";
import { JournalService } from "./journal.service";

/** «Журнал решений» (этап 3, шаг 4) — только чтение. */
@Controller("admin/journal")
@UseGuards(AuthGuard)
export class JournalController {
  constructor(@Inject(JournalService) private readonly journal: JournalService) {}

  @Get()
  @Roles(...REVIEW_READ)
  list(@Query() query: unknown) {
    return this.journal.list(parse(JournalQuery, query));
  }

  @Get("actors")
  @Roles(...REVIEW_READ)
  actors() {
    return this.journal.actors();
  }
}
