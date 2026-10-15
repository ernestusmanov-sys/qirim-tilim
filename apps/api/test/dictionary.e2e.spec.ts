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

/** «Словарь»: проверка и утверждение (этап 3, шаг 1; решения владельца 2026-10-15). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const review = (who: string, lexeme: string, body: object) =>
  http().post(`/admin/dictionary/lexemes/${lexeme}/review`).set(as(who)).send(body);

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  for (const [who, role] of [["reviewer", "reviewer"], ["reviewer2", "reviewer"], ["owner", "owner"]]) {
    await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)",
      [`${who}@qirim.test`, pw, who, role]);
  }
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author", "reviewer", "reviewer2", "owner"]) {
    const email = ["reviewer", "reviewer2", "owner"].includes(who) ? `${who}@qirim.test` : fx.users[who as "editor" | "author"].email;
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
  // Слова: «агъланмакъ» и «агъыз» создаёт редактор, «агъач» — сам проверяющий (для правила четырёх глаз).
  const batch = (who: string, group: string) => http().post("/admin/review/batch-confirm").set(as(who)).send({ group_ids: [group] });
  ids.clean = (await batch("editor", fx.groups.clean)).body.results[0].lexeme_ids[0];
  ids.own = (await batch("reviewer", fx.groups.existing)).body.results[0].lexeme_ids[0];
  const agyz = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr, variants: [{ text: "авыз", kind: "dialect" }],
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  ids.agyz = agyz.body.lexeme_ids[0];
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("проверка", () => {
  it("редактор и автор проверить не могут", async () => {
    expect((await review("editor", ids.clean, { action: "verify" })).status).toBe(403);
    expect((await review("author", ids.clean, { action: "verify" })).status).toBe(403);
  });

  it("проверяющий: слово, значения, переводы, варианты → «проверено», с ревизиями и журналом", async () => {
    const res = await review("reviewer", ids.agyz, { action: "verify", note: "сверено с КР" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("verified");
    const st = await one(`SELECT
      (SELECT array_agg(DISTINCT review_status) FROM lang.senses WHERE lexeme_id = $1) AS senses,
      (SELECT array_agg(DISTINCT t.review_status) FROM lang.translations t JOIN lang.senses s ON s.id = t.sense_id WHERE s.lexeme_id = $1) AS tr,
      (SELECT array_agg(DISTINCT review_status) FROM lang.lexeme_variants WHERE lexeme_id = $1) AS vars`, [ids.agyz]);
    expect(st).toEqual({ senses: ["verified"], tr: ["verified"], vars: ["verified"] });
    expect(await one("SELECT action, note FROM lang.review_actions WHERE lexeme_id = $1", [ids.agyz]))
      .toEqual({ action: "verify", note: "сверено с КР" });
    // слово + 2 значения + 4 перевода + 1 вариант
    expect(Number((await one(`SELECT count(*) FROM ops.revisions WHERE new_value->>'review_status' = 'verified'
      AND actor_type = 'human'`)).count)).toBe(8);
  });

  it("четыре глаза: своё решение не проверить — ни через API, ни прямо в базе", async () => {
    const res = await review("reviewer", ids.own, { action: "verify" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/решение принимали вы/);
    const card = await http().get(`/admin/dictionary/lexemes/${ids.own}`).set(as("reviewer"));
    expect(card.body.can).toMatchObject({ verify: false, own_decision: true });
    const reviewerId = (await one("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).id;
    const api = new Client({ connectionString: TEST_API_URL });
    await api.connect();
    try {
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewerId]);
      await expect(api.query("UPDATE lang.lexemes SET review_status = 'verified' WHERE id = $1", [ids.own]))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await api.query("ROLLBACK");
      await api.end();
    }
  });
});

describe("возврат на доработку", () => {
  it("без комментария — нельзя", async () => {
    const res = await review("reviewer", ids.agyz, { action: "return", note: " " });
    expect(res.status).toBe(400);
  });

  it("вернуть одно значение: оно и слово — «требует проверки», остальное снова «импортировано»", async () => {
    const senses = (await db.query("SELECT id, sense_order FROM lang.senses WHERE lexeme_id = $1 ORDER BY sense_order", [ids.agyz])).rows;
    const res = await review("reviewer", ids.agyz, { action: "return", note: "значение 2: «жерло» — проверить", sense_ids: [senses[1].id] });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("needs_review");
    const st = (await db.query("SELECT sense_order, review_status FROM lang.senses WHERE lexeme_id = $1 ORDER BY 1", [ids.agyz])).rows;
    expect(st).toEqual([{ sense_order: 1, review_status: "imported" }, { sense_order: 2, review_status: "needs_review" }]);
    expect((await review("reviewer", ids.agyz, { action: "verify" })).status).toBe(409);
    const foreign = await review("reviewer", ids.clean, { action: "return", note: "x", sense_ids: [senses[0].id] });
    expect(foreign.status).toBe(400);
  });
});

describe("утверждение", () => {
  it("проверяющий не утверждает; владелец — только проверенное", async () => {
    expect((await review("reviewer", ids.clean, { action: "approve" })).status).toBe(403);
    expect((await review("owner", ids.clean, { action: "approve" })).status).toBe(409);       // ещё «импортировано»
    expect((await review("reviewer", ids.clean, { action: "verify" })).status).toBe(200);
    const res = await review("owner", ids.clean, { action: "approve" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("approved");
    expect(await one(`SELECT (SELECT array_agg(DISTINCT review_status) FROM lang.senses WHERE lexeme_id = $1) AS s`, [ids.clean]))
      .toEqual({ s: ["approved"] });
  });

  it("в базе «утверждено» может поставить только владелец", async () => {
    const reviewerId = (await one("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).id;
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewerId]);
      await expect(db.query(
        "INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'тест', 'word', 'approved')"))
        .rejects.toMatchObject({ code: "42501", message: "Утверждает только владелец" });
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("открытое расхождение не даёт утвердить — ни по одному, ни пакетом", async () => {
    expect((await review("reviewer2", ids.own, { action: "verify" })).status).toBe(200);  // не принимал решение
    await db.query("INSERT INTO lang.conflicts(lexeme_id, description) VALUES ($1, 'тест')", [ids.own]);
    const single = await review("owner", ids.own, { action: "approve" });
    expect(single.status).toBe(409);
    expect(single.body.message).toMatch(/расхождения: 1/);
    const batch = await http().post("/admin/dictionary/batch-approve").set(as("owner")).send({ lexeme_ids: [ids.own, ids.clean] });
    expect(batch.body).toMatchObject({ approved: 0, failed: 2 });
    expect((await http().post("/admin/dictionary/batch-approve").set(as("reviewer")).send({ lexeme_ids: [ids.own] })).status).toBe(403);
    await db.query("UPDATE lang.conflicts SET status = 'resolved', resolution = 'keep_both' WHERE lexeme_id = $1", [ids.own]);
    const ok = await http().post("/admin/dictionary/batch-approve").set(as("owner")).send({ lexeme_ids: [ids.own] });
    expect(ok.body).toMatchObject({ approved: 1, failed: 0 });
    expect((await one("SELECT in_batch FROM lang.review_actions WHERE lexeme_id = $1 AND action = 'approve'", [ids.own])).in_batch).toBe(true);
  });
});

describe("список и карточка", () => {
  it("сводка по статусам и фильтры", async () => {
    const summary = await http().get("/admin/dictionary/summary").set(as("author"));
    expect(summary.body).toMatchObject({ approved: 2, needs_review: 1, imported: 0, verified: 0 });
    const byTranslation = await http().get("/admin/dictionary/lexemes?status=all&q=дуло").set(as("author"));
    expect(byTranslation.body.items.map((l: { lemma: string }) => l.lemma)).toEqual(["агъыз"]);
    const returned = await http().get("/admin/dictionary/lexemes?status=needs_review").set(as("author"));
    expect(returned.body.items[0]).toMatchObject({ lemma: "агъыз", returned_senses: 1, sense_count: 2, sources: ["KR", "RK"] });
    expect(returned.body.items[0].decided.by).toBe(fx.users.editor.email);
    const byRk = await http().get("/admin/dictionary/lexemes?status=all&source=RK").set(as("author"));
    expect(byRk.body.items.map((l: { lemma: string }) => l.lemma)).toEqual(["агъыз"]);
  });

  it("карточка: значения, свидетельства, история проверки и правок", async () => {
    const res = await http().get(`/admin/dictionary/lexemes/${ids.agyz}`).set(as("reviewer"));
    expect(res.status).toBe(200);
    expect(res.body.senses.map((s: { review_status: string }) => s.review_status)).toEqual(["imported", "needs_review"]);
    expect(res.body.reviews.map((r: { action: string }) => r.action)).toEqual(["verify", "return"]);
    expect(res.body.attestations.map((a: { src: string }) => a.src).sort()).toEqual(["KR", "RK", "RK"]);
    expect(res.body.revisions.length).toBeGreaterThan(8);
    expect(res.body.can).toMatchObject({ verify: false, return: false, approve: false });
  });
});

const edit = (who: string, lexeme: string, body: object) =>
  http().put(`/admin/dictionary/lexemes/${lexeme}`).set(as(who)).send(body);
type Card = {
  review_status: string;
  variants: Array<{ id: string; text: string; variant_kind: string }>;
  senses: Array<{ id: string; review_status: string; labels_raw: string[] | null;
    translations: Array<{ id?: string; text: string; kind: string; review_status?: string }> }>;
};
const card = async (lexeme: string): Promise<Card> => (await http().get(`/admin/dictionary/lexemes/${lexeme}`).set(as("editor"))).body;
const asInput = (lx: Card) => ({
  senses: lx.senses.map((s) => ({ id: s.id, labels: s.labels_raw ?? [], translations: s.translations.map(({ id, text, kind }) => ({ id, text, kind })) })),
  variants: lx.variants.map((v) => ({ id: v.id, text: v.text, kind: v.variant_kind })),
});
const attCount = async (lexeme: string) => Number((await one(`SELECT count(*) FROM lang.attestations a WHERE a.lexeme_id = $1
  OR a.sense_id IN (SELECT id FROM lang.senses WHERE lexeme_id = $1)
  OR a.translation_id IN (SELECT t.id FROM lang.translations t JOIN lang.senses s ON s.id = t.sense_id WHERE s.lexeme_id = $1)`, [lexeme])).count);

describe("правка редактором (шаг 1б)", () => {
  it("проверяющий и автор не правят", async () => {
    const body = asInput(await card(ids.agyz));
    expect((await edit("reviewer", ids.agyz, body)).status).toBe(403);
    expect((await edit("author", ids.agyz, body)).status).toBe(403);
  });

  it("без изменений — ничего не пишется, статус прежний", async () => {
    const res = await edit("editor", ids.agyz, asInput(await card(ids.agyz)));
    expect(res.body).toEqual({ changed: 0, status: "needs_review" });
  });

  it("возвращённое: убрать перевод, добавить новый, помета, порядок, вариант → снова «импортировано»", async () => {
    const lx = await card(ids.agyz);
    const [rot, dulo] = lx.senses;
    const before = await attCount(ids.agyz);
    const res = await edit("editor", ids.agyz, {
      note: "значение 2 — «жерло» убрал, добавил «ствол»; поставил первым",
      senses: [
        { id: dulo.id, translations: [...dulo.translations.filter((t) => t.text !== "жерло"), { text: "ствол", kind: "accepted" }] },
        { id: rot.id, labels: ["анат."], translations: rot.translations },
      ],
      variants: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("imported");
    const after = await card(ids.agyz);
    expect(after.review_status).toBe("imported");
    expect(after.senses.map((s) => s.translations.map((t) => t.text).sort())).toEqual([["дуло", "ствол"], ["рот", "уста"]]);
    expect(after.senses.map((s) => s.review_status)).toEqual(["imported", "imported"]);
    expect(after.senses[1].labels_raw).toEqual(["анат."]);
    expect(after.variants).toEqual([]);
    expect(await attCount(ids.agyz)).toBe(before);                 // свидетельства не потерялись
    expect(await one("SELECT action FROM lang.review_actions WHERE lexeme_id = $1 ORDER BY created_at DESC LIMIT 1", [ids.agyz]))
      .toEqual({ action: "edit" });
    const deleted = await one(`SELECT old_value->>'text' AS text FROM ops.revisions WHERE entity_table = 'lang.translations' AND new_value IS NULL`);
    expect(deleted.text).toBe("жерло");
  });

  it("значение со свидетельствами молча не удалить — только объединить; при объединении свидетельства переходят", async () => {
    const lx = await card(ids.agyz);
    const [dulo, rot] = lx.senses;
    const drop = await edit("editor", ids.agyz, { senses: [{ id: dulo.id, translations: dulo.translations }] });
    expect(drop.status).toBe(400);
    expect(drop.body.message).toMatch(/объедините/);
    const before = await attCount(ids.agyz);
    const merged = await edit("editor", ids.agyz, {
      senses: [{ id: dulo.id, merged_from: [rot.id], translations: [...dulo.translations, ...rot.translations] }],
    });
    expect(merged.status).toBe(200);
    const after = await card(ids.agyz);
    expect(after.senses).toHaveLength(1);
    expect(after.senses[0].translations).toHaveLength(4);
    expect(await attCount(ids.agyz)).toBe(before);
    expect(Number((await one("SELECT count(*) FROM lang.attestations WHERE sense_id = $1", [rot.id])).count)).toBe(0);
  });

  it("чужие id, дубли и значение без перевода отвергаются", async () => {
    const lx = await card(ids.agyz);
    const other = await card(ids.clean);
    const s = lx.senses[0];
    expect((await edit("editor", ids.agyz, { senses: [{ id: other.senses[0].id, translations: [{ text: "x" }] }] })).status).toBe(400);
    expect((await edit("editor", ids.agyz, { senses: [{ id: s.id, translations: [...s.translations, { text: "дуло" }] }] })).status).toBe(400);
    expect((await edit("editor", ids.agyz, { senses: [{ id: s.id, translations: [] }] })).status).toBe(400);
  });

  it("правка утверждённого возвращает его к проверяющему", async () => {
    const lx = await card(ids.clean);
    expect(lx.review_status).toBe("approved");
    const body = asInput(lx);
    body.senses[0].translations.push({ id: undefined, text: "новый перевод", kind: "extra" });
    const res = await edit("editor", ids.clean, body);
    expect(res.status).toBe(200);
    const after = await card(ids.clean);
    expect(after.review_status).toBe("imported");
    const statuses = after.senses.flatMap((s) => [s.review_status, ...s.translations.map((t) => t.review_status)]);
    expect(new Set(statuses)).toEqual(new Set(["imported"]));
  });
});

/** Открытые расхождения слова (шаг 3) — решить без изменения данных, где можно: утверждению они мешают. */
async function settleConflicts(lexeme: string, who: string) {
  const NO_CHANGE: Record<string, string> = { unattached: "rejected", duplicate: "keep_both", label: "keep_label" };
  const open = (await http().get(`/admin/conflicts?lexeme_id=${lexeme}`).set(as(who))).body.items as Array<{ id: string; rule: string }>;
  for (const c of open) {
    // «Перевод изменён» — подтвердить его нынешний вид: данные не меняются, правкой это не считается.
    let resolution = NO_CHANGE[c.rule];
    if (c.rule === "changed") {
      const d = (await http().get(`/admin/conflicts/${c.id}`).set(as(who))).body;
      resolution = d.senses.flatMap((s: { translations: Array<{ id: string; kind: string }> }) => s.translations)
        .find((t: { id: string }) => t.id === d.detail.translation_id).kind;
    }
    const res = await http().post(`/admin/conflicts/${c.id}/resolve`).set(as(who)).send({ resolution });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(false);
  }
}

describe("четыре глаза на правке и утверждении", () => {
  it("кто правил — не проверяет", async () => {
    const body = asInput(await card(ids.agyz));
    body.senses[0].labels = ["анат."];
    expect((await edit("owner", ids.agyz, body)).status).toBe(200);
    const res = await review("owner", ids.agyz, { action: "verify" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/правили вы/);
    expect((await http().get(`/admin/dictionary/lexemes/${ids.agyz}`).set(as("owner"))).body.can)
      .toMatchObject({ verify: false, own_edit: true });
    expect((await review("reviewer", ids.agyz, { action: "verify" })).status).toBe(200);
    expect((await review("owner", ids.agyz, { action: "approve" })).body.message).toMatch(/открыты расхождения/);
    await settleConflicts(ids.agyz, "reviewer");
    expect((await review("owner", ids.agyz, { action: "approve" })).status).toBe(200);   // проверял другой
  });

  it("кто проверил — не утверждает (владелец в обеих ролях), ни через API, ни в базе", async () => {
    expect((await review("owner", ids.clean, { action: "verify" })).status).toBe(200);
    await settleConflicts(ids.clean, "owner");
    const res = await review("owner", ids.clean, { action: "approve" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/проверяли вы/);
    expect((await http().get(`/admin/dictionary/lexemes/${ids.clean}`).set(as("owner"))).body.can)
      .toMatchObject({ approve: false, own_verify: true });
    const batch = await http().post("/admin/dictionary/batch-approve").set(as("owner")).send({ lexeme_ids: [ids.clean] });
    expect(batch.body).toMatchObject({ approved: 0, failed: 1 });
    const ownerId = (await one("SELECT id FROM learn.users WHERE email = 'owner@qirim.test'")).id;
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [ownerId]);
      await expect(db.query("UPDATE lang.lexemes SET review_status = 'approved' WHERE id = $1", [ids.clean]))
        .rejects.toMatchObject({ code: "42501", message: "Утверждает не тот, кто проверял (четыре глаза)" });
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
