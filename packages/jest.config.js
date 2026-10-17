/** Тесты общих пакетов — чистые функции, без базы и сети. */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/answer-check/test", "<rootDir>/srs/test"],
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.test.json" }] },
};
