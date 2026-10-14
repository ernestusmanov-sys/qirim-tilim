import { Controller, Get, Inject } from "@nestjs/common";
import { DbService } from "./db/db.service";

@Controller("health")
export class HealthController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  @Get()
  async health() {
    const [row] = await this.db.query<{ version: string }>("SELECT max(version) AS version FROM public.schema_migrations");
    return { status: "ok", schema: row?.version ?? null };
  }
}
