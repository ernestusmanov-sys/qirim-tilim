process.env.NODE_ENV = "test";
import { hash } from "@node-rs/argon2";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { ARGON2_OPTIONS } from "../src/auth/roles";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** «Расхождения»: четыре правила и решения человека (этап 3, шаг 3; ТЗ, раздел 6). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
let agyz: string;

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
type Row = { id: string; rule: string; status: string; resolution: string | null; description: string };
const conflicts = async (lexeme: string, status = "all"): Promise<Row[]> =>
  (await http().get(`/admin/conflicts?lexeme_id=${lexeme}&status=${status}`).set(as("author"))).body.items;
const resolve = (who: string, id: string, body: object) => http().post(`/admin/conflicts/${id}/resolve`).set(as(who)).send(body);
type Card = { review_status: string; senses: Array<{ id: string; labels_raw: string[] | null; translations: Array<{ id: string; text: string; kind: string }> }>;
  variants: Array<{ id: string; text: string; variant_kind: string }> };
const card = async (lexeme: string): Promise<Card> => (await http().get(`/admin/dictionary/lexemes/${lexeme}`).set(as("editor"))).body;
const asInput = (lx: Card) => ({
  senses: lx.senses.map((s) => ({ id: s.id, labels: s.labels_raw ?? [], translations: s.translations.map(({ id, text, kind }) => ({ id, text, kind })) })),
  variants: lx.variants.map((v) => ({ id: v.id, text: v.text, kind: v.variant_kind })),
});
const edit = (lexeme: string, body: object) => http().put(`/admin/dictionary/lexemes/${lexeme}`).set(as("editor")).send(body);

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  for (const who of ["reviewer", "owner"]) {
    await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)",
      [`${who}@qirim.test`, pw, who, who]);
  }
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author", "reviewer", "owner"]) {
    const email = ["reviewer", "owner"].includes(who) ? `${who}@qirim.test` : fx.users[who as "editor" | "author"].email;
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
  // «агъыз» из очереди: «рот» и «дуло» привязаны, РК «ротовой» — нет.
  const res = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr,
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  agyz = res.body.lexeme_ids[0];
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("правила", () => {
  it("unattached: решение очереди с непривязанным свидетельством открывает расхождение", async () => {
    const rows = await conflicts(agyz);
    expect(rows.map((r) => [r.rule, r.status, r.description])).toEqual([
      ["unattached", "open", "РК «ротовой» не отнесено ни к одному значению"],
    ]);
    const summary = await http().get("/admin/conflicts/summary").set(as("author"));
    expect(summary.body.unattached).toEqual({ open: 1, needs_check: 0 });
  });

  it("duplicate и changed: правка редактора — повтор и перевод не из источников; убрал — закрылись сами", async () => {
    const lx = await card(agyz);
    const body = asInput(lx);
    body.senses[1].translations.push({ text: "рот" } as never, { text: "ствол" } as never);
    expect((await edit(agyz, body)).status).toBe(200);
    const open = (await conflicts(agyz, "open")).map((r) => [r.rule, r.description]);
    expect(open).toEqual(expect.arrayContaining([
      ["duplicate", "«рот» в значениях 1 и 2"],
      ["changed", "«ствол» (значение 2) нет ни в одном источнике"],
    ]));
    const after = await card(agyz);
    const fixed = asInput(after);
    fixed.senses[1].translations = fixed.senses[1].translations.filter((t) => t.text !== "ствол");
    expect((await edit(agyz, fixed)).status).toBe(200);
    const changed = (await conflicts(agyz)).find((r) => r.rule === "changed")!;
    expect(changed).toMatchObject({ status: "resolved", resolution: "gone" });
  });

  it("повторный поиск не плодит дублей", async () => {
    const before = (await conflicts(agyz)).length;
    expect((await edit(agyz, asInput(await card(agyz)))).body.changed).toBe(0);
    await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({ action: "postpone" });
    expect((await conflicts(agyz)).length).toBe(before);
  });

  it("label: источник даёт значению помету, которой у значения нет", async () => {
    const proposal = {
      lexemes: [{ homonym: null, lemma: "абажур", entry: fx.entries.kr, location: "абзац 6", variants: [],
        senses: [{ order: 1, ru: ["абажур"], labels: [], attestations: [{ candidate: fx.candidates.foreign, entry: fx.entries.rkRot,
          src: "RK", ru: "абажур", labels: ["уст"], location: "абзац 6" }] }] }],
      unmapped: [], phrases: [], candidates: [fx.candidates.foreign],
    };
    const g = (await one(`INSERT INTO src.review_groups(group_key, display, tier, lexeme_kind, sources, source_count, candidate_count,
      total_senses, confirmed_senses, issues, proposal) VALUES ('абажур', 'абажур', 'A', 'word', '{KR,RK}', 2, 1, 1, 1, '{}', $1) RETURNING id`,
      [JSON.stringify(proposal)])).id;
    const res = await http().post(`/admin/review/groups/${g}/decision`).set(as("editor")).send({
      action: "create", lexemes: [{ lemma: "абажур", lexeme_kind: "word", senses: [{ ru: ["абажур"], attestations: [fx.candidates.foreign] }] }] });
    const id = res.body.lexeme_ids[0];
    const rows = await conflicts(id);
    expect(rows.map((r) => [r.rule, r.description])).toEqual([["label", "РК даёт помету «уст.» (абзац 6), у значения 1 её нет"]]);
    const ok = await resolve("reviewer", rows[0].id, { resolution: "add_label", note: "в РК — уст." });
    expect(ok.status).toBe(200);
    expect((await card(id)).senses[0].labels_raw).toEqual(["уст."]);
    expect((await conflicts(id, "open"))).toEqual([]);
  });
});

describe("решения", () => {
  it("права и допустимые варианты", async () => {
    const [u] = await conflicts(agyz, "open").then((r) => r.filter((x) => x.rule === "unattached"));
    expect((await resolve("author", u.id, { resolution: "rejected" })).status).toBe(403);
    expect((await resolve("editor", u.id, { resolution: "keep_both" })).status).toBe(400);
    expect((await resolve("editor", u.id, { resolution: "extra" })).status).toBe(400);   // не выбрано значение
    expect((await resolve("editor", u.id, { resolution: "needs_check", note: " " })).status).toBe(400);
  });

  it("«требует проверки» — открыто, с комментарием; утвердить слово нельзя", async () => {
    const [u] = (await conflicts(agyz, "open")).filter((x) => x.rule === "unattached");
    const res = await resolve("reviewer", u.id, { resolution: "needs_check", note: "«ротовой» — прилагательное, спросить знатока" });
    expect(res.body).toMatchObject({ status: "open", resolution: "needs_check" });
    const detail = await http().get(`/admin/conflicts/${u.id}`).set(as("author"));
    expect(detail.body).toMatchObject({ status: "open", resolution_note: "«ротовой» — прилагательное, спросить знатока", can_resolve: false });
    expect(detail.body.history.map((h: { new_value: { resolution?: string } }) => h.new_value.resolution)).toEqual([undefined, "needs_check"]);
    expect(detail.body.source_entry).toMatchObject({ headword_raw: "ротов/ой" });
  });

  it("unattached → «дополнительный»: перевод добавлен в значение со свидетельством источника", async () => {
    const [u] = (await conflicts(agyz, "open")).filter((x) => x.rule === "unattached");
    const lx = await card(agyz);
    const res = await resolve("editor", u.id, { resolution: "extra", sense_id: lx.senses[0].id, note: "ротовой — как доп. перевод" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "resolved", resolution: "extra", changed: true });
    const t = await one(`SELECT t.id, t.kind FROM lang.translations t WHERE t.sense_id = $1 AND t.text = 'ротовой'`, [lx.senses[0].id]);
    expect(t.kind).toBe("extra");
    const att = await one("SELECT e.headword_raw FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id WHERE a.translation_id = $1", [t.id]);
    expect(att.headword_raw).toBe("ротов/ой");
  });

  it("duplicate → оставить в одном значении: из другого перевод убран, свидетельства на месте", async () => {
    const [d] = (await conflicts(agyz, "open")).filter((x) => x.rule === "duplicate");
    const lx = await card(agyz);
    const res = await resolve("editor", d.id, { resolution: "keep_a", sense_id: lx.senses[0].id });
    expect(res.status).toBe(200);
    const after = await card(agyz);
    expect(after.senses[1].translations.map((t) => t.text)).not.toContain("рот");
    expect(after.senses[0].translations.map((t) => t.text)).toContain("рот");
  });

  it("решение, меняющее данные, — это правка: проверенное снова к проверяющему, решавший его не проверяет", async () => {
    const lx = await card(agyz);
    const body = asInput(lx);
    body.senses[0].translations.push({ text: "пасть" } as never, { text: "зев" } as never);
    await edit(agyz, body);
    const verify = (who: string) => http().post(`/admin/dictionary/lexemes/${agyz}/review`).set(as(who)).send({ action: "verify" });
    expect((await verify("reviewer")).status).toBe(200);
    const changed = (await conflicts(agyz, "open")).filter((x) => x.rule === "changed");
    expect(changed).toHaveLength(2);
    // Ревью безопасности b27a8df: проверяющий менял данные решением и оставлял слово «проверенным».
    const byReviewer = await resolve("reviewer", changed[0].id, { resolution: "archaic" });
    expect(byReviewer.body).toMatchObject({ lexeme_status: "imported", changed: true });
    const again = await verify("reviewer");
    expect(again.status).toBe(403);
    expect(again.body.message).toMatch(/правили вы/);
    const byEditor = await resolve("editor", changed[1].id, { resolution: "dialect" });
    expect(byEditor.body).toMatchObject({ lexeme_status: "imported", changed: true });
    const labels = (await db.query(`SELECT text, usage_label FROM lang.translations WHERE text IN ('пасть', 'зев') ORDER BY text`)).rows;
    expect(labels.map((r) => r.usage_label).sort()).toEqual(["диал.", "уст."]);
    const edits = await one("SELECT count(*)::int AS n FROM lang.review_actions WHERE lexeme_id = $1 AND action = 'edit' AND note LIKE 'Расхождение:%'", [agyz]);
    expect(edits.n).toBe(4);   // и два прежних решения с изменением: «ротовой» добавлен, повтор «рот» снят
  });

  it("решение без изменения данных статус не трогает и правкой не считается", async () => {
    const [u] = (await conflicts(agyz, "open")).filter((x) => x.rule === "unattached");
    const before = (await card(agyz)).review_status;
    if (u) {
      const res = await resolve("owner", u.id, { resolution: "rejected" });
      expect(res.body).toMatchObject({ status: "resolved", changed: false, lexeme_status: before });
    }
    const edits = await one("SELECT count(*)::int AS n FROM lang.review_actions ra JOIN learn.users u ON u.id = ra.actor_id WHERE ra.lexeme_id = $1 AND ra.action = 'edit' AND u.role = 'owner'", [agyz]);
    expect(edits.n).toBe(0);
  });
});

describe("объединение в очереди", () => {
  it("новые значения у утверждённого слова возвращают его проверяющему", async () => {
    const res = await http().post("/admin/review/batch-confirm").set(as("editor")).send({ group_ids: [fx.groups.clean] });
    const id = res.body.results[0].lexeme_ids[0];
    await http().post(`/admin/dictionary/lexemes/${id}/review`).set(as("reviewer")).send({ action: "verify" });
    expect((await http().post(`/admin/dictionary/lexemes/${id}/review`).set(as("owner")).send({ action: "approve" })).status).toBe(200);
    const merge = await http().post(`/admin/review/groups/${fx.groups.withIssues}/decision`).set(as("editor")).send({
      action: "merge", target_lexeme_id: id, senses: [{ ru: ["горевать"] }] });
    expect(merge.status).toBe(200);
    expect((await card(id)).review_status).toBe("imported");
  });
});
