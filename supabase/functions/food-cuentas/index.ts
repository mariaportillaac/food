// Crea cuentas de usuario y cambia contraseñas. Solo para administración.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: "Datos no válidos." }); }
  const password = String(body?.password ?? "");
  if (password.length < 8 || password.length > 72) return reply(400, { error: "La contraseña debe tener entre 8 y 72 caracteres." });

  const create = async (owner: boolean, p_huella = "") => {
    const name = String(body.name ?? "").trim().slice(0, 60);
    const username = String(body.username ?? "").trim().toLowerCase();
    const role = owner || body.role === "admin" ? "admin" : "seller";
    if (!name) return reply(400, { error: "Escribe el nombre." });
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) return reply(400, { error: "El usuario lleva de 3 a 30 letras sin tilde o números, sin espacios." });
    const { data, error } = await admin.auth.admin.createUser({
      email: `${username}@food.usuarios.invalid`, password, email_confirm: true, user_metadata: { name, app: "food" },
    });
    if (error || !data.user) {
      return reply(400, { error: error?.code === "email_exists" ? "Ese usuario ya existe. Elige otro." : "No se pudo crear la cuenta. Prueba con una contraseña más segura." });
    }
    const allowed = !owner || (await admin.rpc("food_codigo", { p_huella, p_usar: true })).data === true;
    const { error: e2 } = allowed
      ? await admin.from("food_profiles").insert({ id: data.user.id, name, username, role, active: true, owner })
      : { error: true };
    if (e2) {
      await admin.auth.admin.deleteUser(data.user.id);
      return reply(500, { error: "No se pudo crear la cuenta. Intenta de nuevo." });
    }
    return reply(200, { id: data.user.id, username });
  };

  // La cuenta dueña se crea, o recupera su contraseña, con un código de un solo uso.
  if (body.action === "owner") {
    const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
    const p_huella = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data: valid } = await admin.rpc("food_codigo", { p_huella, p_usar: false });
    if (valid !== true) return reply(403, { error: "El código no es válido o ya se usó." });
    const { data: owner, error: e0 } = await admin.from("food_profiles").select("id,username").eq("owner", true).maybeSingle();
    if (e0) return reply(500, { error: "No se pudo comprobar la cuenta. Intenta de nuevo." });
    if (owner) {
      const { data: used } = await admin.rpc("food_codigo", { p_huella, p_usar: true });
      if (used !== true) return reply(403, { error: "El código no es válido o ya se usó." });
      const { error } = await admin.auth.admin.updateUserById(owner.id, { password });
      return error ? reply(400, { error: "No se pudo cambiar la contraseña." }) : reply(200, { username: owner.username });
    }
    return await create(true, p_huella);
  }

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /i, "");
  const { data: caller } = token ? await admin.auth.getUser(token) : { data: null };
  if (!caller?.user) return reply(401, { error: "Vuelve a entrar con tu cuenta." });
  const { data: me } = await admin.from("food_profiles").select("role,active").eq("id", caller.user.id).maybeSingle();
  if (!me?.active || me.role !== "admin") return reply(403, { error: "Solo la administradora puede hacer esto." });

  if (body.action === "password") {
    const { data: target } = await admin.from("food_profiles").select("id,owner").eq("id", String(body.id)).maybeSingle();
    if (!target) return reply(404, { error: "No existe esa cuenta." });
    const { data: u } = await admin.auth.admin.getUserById(target.id);
    if (target.owner || !u?.user?.email?.endsWith("@food.usuarios.invalid")) return reply(403, { error: "Esa persona cambia su contraseña desde su propia cuenta." });
    const { error } = await admin.auth.admin.updateUserById(target.id, { password });
    return error ? reply(400, { error: "No se pudo cambiar. Prueba con una contraseña más segura." }) : reply(200, { ok: true });
  }

  if (body.action === "create") return await create(false);
  return reply(400, { error: "Acción desconocida." });
});
