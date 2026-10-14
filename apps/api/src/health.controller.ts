import { Controller, Get } from "@nestjs/common";
import { DbService } from "./db/db.service";

@Controller("health")
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Get()
  async health() {
    const [row] = await this.db.query<{ version: string }>("SELECT max(version) AS version FROM public.schema_migrations");
    return { status: "ok", schema: row?.version ?? null };
  }
}
