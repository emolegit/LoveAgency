export async function api<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: { "X-LoveAgency": "1", ...options.headers },
    signal: options.signal ?? AbortSignal.timeout?.(30000),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(data?.error || "Не удалось загрузить данные");
  return data;
}
export function photo(id: number, key: string) {
  return "/api/photos/" + id + "/" + encodeURIComponent(key);
}
