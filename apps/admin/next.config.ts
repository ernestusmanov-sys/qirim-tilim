import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/** Адрес API (apps/api). Браузер ходит в него напрямую, поэтому он же — единственный внешний connect-src. */
const apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000").origin;

// Без nonce: nonce заставил бы рендерить каждую страницу динамически, а админка — чистое
// клиентское приложение. Токен лежит в sessionStorage, поэтому главная защита от его кражи —
// не пускать скрипты и запросы ни к кому, кроме себя и API (05-security.md).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self' ${apiOrigin}${isDev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
