/** Тесты чистой логики приложения (src/lib без React Native и Expo): курс, состояние, порядок уроков. */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.test.ts"],
  transform: { "^.+\.ts$": ["ts-jest", { tsconfig: { module: "commonjs", target: "es2020", strict: true, esModuleInterop: true, isolatedModules: true, rootDir: "../..", types: ["jest"] } }] },
  moduleNameMapper: {
    "^@qirim/(answer-check|srs)$": "<rootDir>/../../packages/$1/src",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
};
