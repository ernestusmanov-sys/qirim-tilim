// Подпись release-APK своим ключом (решение 15: прямой APK). android/ генерирует `expo prebuild`
// (папку не правим руками и не коммитим), поэтому подпись вписывается этим плагином.
//
// Ключ и пароли — только из окружения сборки (секреты GitHub Actions, локально — secrets/android):
//   QT_KEYSTORE_FILE      путь к хранилищу ключа (PKCS12)
//   QT_KEYSTORE_PASSWORD  пароль хранилища
//   QT_KEY_ALIAS          имя ключа
//   QT_KEY_PASSWORD       пароль ключа (у PKCS12 — тот же, что у хранилища)
// Без QT_KEYSTORE_FILE release подписывается отладочным ключом — такой APK годится только для
// проверки: обновление поверх него APK с настоящим ключом не встанет.
const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_CONFIG = `
        release {
            if (System.getenv("QT_KEYSTORE_FILE")) {
                storeFile file(System.getenv("QT_KEYSTORE_FILE"))
                storePassword System.getenv("QT_KEYSTORE_PASSWORD")
                keyAlias System.getenv("QT_KEY_ALIAS")
                keyPassword System.getenv("QT_KEY_PASSWORD")
                storeType "pkcs12"
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes('System.getenv("QT_KEYSTORE_FILE")')) return cfg;
    const debugStart = gradle.indexOf("signingConfigs {");
    if (debugStart < 0) throw new Error("with-release-signing: в build.gradle нет signingConfigs — шаблон изменился");
    gradle = gradle.replace(/signingConfigs \{\n(\s+debug \{[\s\S]*?\n\s+\})/, (m, debug) => `signingConfigs {\n${debug}${RELEASE_CONFIG}`);
    const release = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/;
    if (!release.test(gradle)) throw new Error("with-release-signing: не найден signingConfig в buildTypes.release — шаблон изменился");
    gradle = gradle.replace(release,
      '$1signingConfig System.getenv("QT_KEYSTORE_FILE") ? signingConfigs.release : signingConfigs.debug');
    cfg.modResults.contents = gradle;
    return cfg;
  });
};
