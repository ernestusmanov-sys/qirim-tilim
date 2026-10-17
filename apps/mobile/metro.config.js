// Общие пакеты (packages/answer-check, packages/srs) лежат вне приложения и подключены как
// file:-зависимости (симлинки). Metro должен видеть их папку; исходники TypeScript он берёт по полю
// "react-native" в их package.json. Зависимостей у пакетов нет — искать node_modules снаружи не нужно.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../../packages")];

module.exports = config;
