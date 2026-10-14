"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface State<T> {
  key: string;
  data?: T;
  error?: Error;
}

/**
 * Загрузка по ключу: при смене ключа (фильтры, id) запрос повторяется, ответ на устаревший
 * ключ отбрасывается. key = null — не загружать (например, ещё не вошли).
 */
export function useApi<T>(key: string | null, load: () => Promise<T>) {
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<State<T> | null>(null);
  const fullKey = key === null ? null : `${key}#${nonce}`;

  useEffect(() => {
    if (fullKey === null) return;
    let alive = true;
    loadRef.current().then(
      (data) => alive && setState({ key: fullKey, data }),
      (error: Error) => alive && setState({ key: fullKey, error }),
    );
    return () => {
      alive = false;
    };
  }, [fullKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = state && state.key === fullKey ? state : null;
  // Пока идёт перезагрузка, показываем прежние данные — таблица не мигает пустотой.
  const data = current?.data ?? (state && !state.error ? state.data : undefined);
  return { data, error: current?.error, loading: fullKey !== null && !current, reload };
}
