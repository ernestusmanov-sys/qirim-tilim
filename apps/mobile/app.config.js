// Поверх app.json: то, что зависит от сборки.
// QT_ALLOW_HTTP=1 — тестовая сборка: разрешён HTTP без шифрования (локальный API, эмулятор). По умолчанию
// выключено — приложение ходит только по https (ревью безопасности e9bbe3d: пароль и токены по
// открытому каналу).
module.exports = ({ config }) => {
  const allowHttp = process.env.QT_ALLOW_HTTP === "1";
  const plugins = config.plugins.map((p) =>
    Array.isArray(p) && p[0] === "expo-build-properties"
      ? [p[0], { ...p[1], android: { ...p[1].android, usesCleartextTraffic: allowHttp } }]
      : p);
  return { ...config, plugins, extra: { ...config.extra, allowHttp } };
};
