// Sube y borra fotos de productos y el logo. Solo para administración de food.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-food-token",
  "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const secretKey = () => {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (typeof keys.default === "string") return keys.default;
  } catch { /* se usa la clave anterior */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
};
const MAX = 5 * 1024 * 1024;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = req.headers.get("x-food-token") ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) return reply(401, { error: "Vuelve a entrar con tu cuenta." });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { "x-food-token": token } },
  });
  const { data: admin, error } = await sb.rpc("food_es_admin");
  if (error) return reply(500, { error: "No se pudo comprobar la cuenta. Intenta de nuevo." });
  if (admin !== true) return reply(403, { error: "Solo la administradora puede cambiar fotos." });
  const photos = sb.storage.from("food_fotos");

  if (req.method === "DELETE") {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply(400, { error: "Foto no válida." });
    // Una foto que algún negocio todavía usa no se borra.
    const [p, b] = await Promise.all([sb.from("food_products").select("id").eq("image", id).limit(1), sb.from("food_business").select("id").eq("logo", id).limit(1)]);
    if (p.error || b.error) return reply(500, { error: "No se pudo comprobar la foto." });
    if (p.data.length || b.data.length) return reply(409, { error: "Esa foto está en uso." });
    const { error } = await photos.remove([id]);
    return error ? reply(500, { error: "No se pudo borrar la foto." }) : reply(200, { ok: true });
  }
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return reply(413, { error: "La foto es demasiado pesada." });
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX) return reply(413, { error: "La foto es demasiado pesada." });
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return reply(400, { error: "La foto debe ser JPG." });
  const id = crypto.randomUUID();
  const { error: e2 } = await photos.upload(id, bytes, { contentType: "image/jpeg", cacheControl: "31536000" });
  return e2 ? reply(500, { error: "No se pudo subir la foto. Intenta de nuevo." }) : reply(200, { id });
});
