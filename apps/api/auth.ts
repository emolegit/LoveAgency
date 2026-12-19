import { createHmac, timingSafeEqual } from "node:crypto";
export function verifyTelegram(
  raw: string,
  token: string,
  now = Math.floor(Date.now() / 1000),
) {
  const data = new URLSearchParams(raw);
  if (data.size !== new Set(data.keys()).size) return null;
  const hash = data.get("hash") ?? "";
  const time = Number(data.get("auth_date"));
  if (
    !/^[a-f0-9]{64}$/.test(hash) ||
    !Number.isSafeInteger(time) ||
    time > now + 30 ||
    now - time > 300
  )
    return null;
  data.delete("hash");
  data.sort();
  const fields = [...data].map(([k, v]) => k + "=" + v).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  if (
    !timingSafeEqual(
      Buffer.from(hash, "hex"),
      createHmac("sha256", secret).update(fields).digest(),
    )
  )
    return null;
  try {
    const id = JSON.parse(data.get("user") ?? "{}").id;
    if (Number.isSafeInteger(id) && id > 0) return { id: String(id), hash };
  } catch {}
  return null;
}
