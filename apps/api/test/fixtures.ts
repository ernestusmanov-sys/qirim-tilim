import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { ARGON2_OPTIONS } from "../src/auth/roles";

/** Владелец схем — миграции и подготовка данных. */
export const TEST_URL = process.env.DATABASE_URL ?? "postgres://qirim:qirim_dev_only@localhost:5432/qirim_tilim_test";
/** Роль самого API (qirim_api) на той же тестовой базе: тесты гоняют приложение с её правами. */
export const TEST_API_URL = process.env.API_DATABASE_URL ?? (() => {
  const u = new URL(TEST_URL);
  u.username = "qirim_api";
  u.password = process.env.QIRIM_API_PASSWORD ?? "qirim_api_dev_only";
  return u.toString();
})();
export const PASSWORD = "correct horse battery staple";

export interface Fixture {
  users: Record<"editor" | "author" | "learner", { id: string; email: string }>;
  groups: { agyz: string; clean: string; withIssues: string; existing: string };
  candidates: { krHead: string; rkRot: string; rkDulo: string; rkRotovoy: string; foreign: string };
  entries: { kr: string; rkRot: string };
}

/**
 * Маленький, но настоящий кусок данных: статья крт.-рус. «агъыз» (2 значения), две статьи
 * рус.-крт. («рот», «дуло») и неразложенное «ротовой» — как в очереди из Фазы 0.
 */
export async function seed(): Promise<Fixture> {
  if (!/_test(\?|$)/.test(new URL(TEST_URL).pathname + new URL(TEST_URL).search)) {
    throw new Error(`Тесты чистят базу — нужна база с суффиксом _test, а не ${TEST_URL}`);
  }
  const c = new Client({ connectionString: TEST_URL });
  await c.connect();
  try {
    await c.query(`TRUNCATE src.review_decisions, src.review_groups, lang.attestations, lang.translations, lang.senses,
      lang.lexeme_variants, lang.lexemes, src.import_issues, src.lexeme_candidates, src.entry_senses, src.source_entries,
      src.import_batches, src.source_files, src.sources, ops.revisions, ops.admin_audit, learn.users CASCADE`);
    const q = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];
    const pw = await hash(PASSWORD, ARGON2_OPTIONS);
    const user = async (email: string, role: string) => ({
      id: (await q("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1,$2,$3,$4) RETURNING id",
        [email, pw, email, role])).id as string, email });
    const users = { editor: await user("editor@qirim.test", "editor"), author: await user("author@qirim.test", "author"),
                    learner: await user("learner@qirim.test", "learner") };

    const source = async (title: string, direction: string) => (await q(
      `INSERT INTO src.sources(title, kind, direction, content_type) VALUES ($1, 'owner_dictionary', $2, 'general_dictionary') RETURNING id`,
      [title, direction])).id as string;
    const batch = async (sourceId: string, name: string) => {
      const f = (await q(`INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, edition_role)
                          VALUES ($1, $2, $2, 'docx', $2, 'primary') RETURNING id`, [sourceId, name])).id;
      return (await q("INSERT INTO src.import_batches(source_file_id, status) VALUES ($1, 'preview_ready') RETURNING id", [f])).id as string;
    };
    const entry = async (b: string, head: string, body: string, loc: string) => (await q(
      `INSERT INTO src.source_entries(import_batch_id, ordinal, headword_raw, body_raw, headword_spans, body_spans, parse_status, location)
       VALUES ($1, 1, $2, $3, '[]', '[]', 'auto_parsed', $4) RETURNING id`, [b, head, body, loc])).id as string;
    const cand = async (entryId: string, text: string, kind: string) => {
      const s = (await q("INSERT INTO src.entry_senses(source_entry_id, target_language) VALUES ($1, 'ru') RETURNING id", [entryId])).id;
      return (await q(`INSERT INTO src.lexeme_candidates(entry_sense_id, "text", language, candidate_kind) VALUES ($1,$2,'kt',$3) RETURNING id`,
        [s, text, kind])).id as string;
    };

    const kr = await batch(await source("КР тест", "multilingual"), "kr.docx");
    const rk = await batch(await source("РК тест", "ru_to_kt"), "rk.docx");
    const krEntry = await entry(kr, "агъыз", "(агъзы) 1. (диал. авыз) рот, уста; 2. дуло, жерло", "абзац 456");
    const rkRot = await entry(rk, "рот", "агъыз, (диал. авыз)", "абзац 822");
    const rkDulo = await entry(rk, "дуло", "1. агъыз", "абзац 2130");
    const rkRotovoy = await entry(rk, "ротов/ой", "агъыз…", "абзац 823");
    const candidates = {
      krHead: await cand(krEntry, "агъыз", "headword"), rkRot: await cand(rkRot, "агъыз", "translation"),
      rkDulo: await cand(rkDulo, "агъыз", "translation"), rkRotovoy: await cand(rkRotovoy, "агъыз", "translation"),
      foreign: await cand(rkRot, "авыз", "variant"),
    };
    const att = (id: string, e: string, ru: string) => ({ candidate: id, src: "RK", ru, entry: e, location: "" });
    const proposal = {
      lexemes: [{ homonym: null, lemma: "агъыз", grammar_note: "агъзы", stress_positions: [], entry: krEntry, location: "абзац 456",
        variants: [{ text: "авыз", usage: "dialect" }],
        senses: [{ order: 1, ru: ["рот", "уста"], labels: [], attestations: [att(candidates.rkRot, rkRot, "рот")] },
                 { order: 2, ru: ["дуло", "жерло"], labels: [], attestations: [att(candidates.rkDulo, rkDulo, "дуло")] }] }],
      unmapped: [att(candidates.rkRotovoy, rkRotovoy, "ротовой")],
      phrases: [],
      candidates: [candidates.krHead, candidates.rkRot, candidates.rkDulo, candidates.rkRotovoy],
    };
    const group = async (key: string, tier: string, issues: string[], p: object) => (await q(
      `INSERT INTO src.review_groups(group_key, display, tier, lexeme_kind, sources, source_count, candidate_count, total_senses,
         confirmed_senses, issues, proposal) VALUES ($1, $1, $2, 'word', '{KR,RK}', 2, 4, 2, 2, $3, $4) RETURNING id`,
      [key, tier, issues, JSON.stringify(p)])).id as string;

    const cleanCand = await cand(krEntry, "агъланмакъ", "headword");
    const groups = {
      agyz: await group("агъыз", "A", ["unmapped_attestations"], proposal),
      clean: await group("агъланмакъ", "A", [], { ...proposal, unmapped: [], candidates: [cleanCand],
        lexemes: [{ ...proposal.lexemes[0], lemma: "агъланмакъ", variants: [],
                    senses: [{ order: 1, ru: ["сетовать"], labels: [], attestations: [] }] }] }),
      withIssues: await group("агъа", "A", ["homonyms"], { ...proposal, candidates: [] }),
      existing: await group("агъач", "B", [], { ...proposal, unmapped: [], candidates: [],
        lexemes: [{ ...proposal.lexemes[0], lemma: "агъач", variants: [], senses: [{ order: 1, ru: ["дерево"], labels: [], attestations: [] }] }] }),
    };
    return { users, groups, candidates, entries: { kr: krEntry, rkRot } };
  } finally {
    await c.end();
  }
}

/**
 * Урок → «проверено» в обход API, как это сделал бы проверяющий (барьер 0017 требует человека с ролью
 * проверяющего, не правившего урок). Для тестов, которым нужен уже проверенный урок.
 */
export async function markLessonReviewed(db: Client, lessonId: string) {
  const { rows: [r] } = await db.query(
    `INSERT INTO learn.users(email, display_name, role) VALUES ('fixture-reviewer@qirim.test', 'Проверяющий (фикстура)', 'reviewer')
     ON CONFLICT (email) DO UPDATE SET role = 'reviewer' RETURNING id`);
  await db.query("BEGIN");
  try {
    await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [r.id]);
    await db.query("UPDATE content.lessons SET status = 'reviewed' WHERE id = $1", [lessonId]);
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
}
