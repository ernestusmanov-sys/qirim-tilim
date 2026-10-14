/** Тесты идут на настоящей базе (DATABASE_URL), с применёнными миграциями — как в CI. */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/test"],
  testTimeout: 30000,
};
