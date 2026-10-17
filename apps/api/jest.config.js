/** Тесты идут на настоящей базе (DATABASE_URL), с применёнными миграциями — как в CI.
 * Общие пакеты — из исходников, чтобы тесты не зависели от их сборки. */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/test"],
  testTimeout: 30000,
  setupFiles: ["<rootDir>/test/setup-env.ts"],
  moduleNameMapper: { "^@qirim/(answer-check|srs)$": "<rootDir>/../../packages/$1/src" },
};
