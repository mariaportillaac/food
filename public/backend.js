// Conexión con Supabase: sesión, datos en vivo, fotos y cuentas.
window.backend = (() => {
  const { url, key } = window.VENTAS_CONFIG || {}, ready = !!(url && key);
  const KEY = 'food-sesion'; let token = ''; try { token = localStorage.getItem(KEY) || '' } catch {}
  // Food tiene sus propios usuarios: la sesión viaja en x-food-token y la base de datos decide qué permite.
  const connect = () => supabase.createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: token ? { 'x-food-token': token } : {} } });
  let sb = ready ? connect() : null;
  const keep = t => { token = t; try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY) } catch {} sb = connect() };
  const fail = e => {
    if (e?.say) throw e;
    const code = e?.code || '', st = e?.status;
    if (code === '42501' || st === 401 || st === 403) throw { code: 'invalid_argument' };
    if (/^2[23]/.test(code)) throw { say: 'Revisa los datos: hay un valor que no es válido.' };
    throw { code: 'unavailable' };
  };
  const ok = async q => { let r; try { r = await q } catch (e) { fail(e) } if (r.error) fail({ code: r.error.code, status: r.status }); return r.data };
  // Funciones que responden { error } con un mensaje para la persona.
  const call = async (name, args) => { const d = await ok(sb.rpc(name, args)); if (d?.error) throw { say: d.error }; return d };
  // ---- sesión y cuentas
  let onOut = () => {};
  const auth = {
    async session() { if (!token) return null; const id = await ok(sb.rpc('food_yo')); if (!id) keep(''); return id },
    async signIn(p_username, p_clave) { keep((await call('food_entrar', { p_username, p_clave })).token) },
    async activate(p_codigo, p_name, p_username, p_clave) { keep((await call('food_activar', { p_codigo, p_name, p_username, p_clave })).token) },
    async password(p_actual, p_nueva) { keep((await call('food_mi_clave', { p_actual, p_nueva })).token) },
    async signOut() { try { await sb.rpc('food_salir') } finally { keep(''); onOut() } },
    onOut(f) { onOut = f }
  };
  const cover = async () => (await sb.rpc('food_portada')).data || {};
  // Negocio de la sesión y estado de su suscripción. Si la base aún no los tiene, responde null.
  const mine = async () => { const r = await sb.rpc('food_mi_negocio'); if (r.error?.code === 'PGRST202') return null; return ok(r) };
  const platform = {
    list: () => call('food_negocios'),
    create: (p_negocio, p_name, p_username, p_clave, p_price, p_until) => call('food_crear_negocio', { p_negocio, p_name, p_username, p_clave, p_price, p_until }),
    save: (p_biz, p_price, p_until, p_suspended, p_note, p_clave) => call('food_suscripcion', { p_biz, p_price, p_until, p_suspended, p_note, p_clave }),
    pay: (p_biz, p_amount, p_day, p_until) => call('food_cobro', { p_biz, p_amount, p_day, p_until })
  };
  const team = {
    async create(p_name, p_username, p_clave, p_role) { await call('food_crear_usuario', { p_name, p_username, p_clave, p_role }); await sync('users') },
    password: (p_id, p_clave) => call('food_cambiar_clave', { p_id, p_clave })
  };
  // ---- tablas en vivo: nada se borra, así que basta pedir lo cambiado desde la última vez
  const T = {
    users: { sel: 'id,name,username,role,active,owner,updated_at', map: r => ({ name: r.name, username: r.username, role: r.role, active: r.active, owner: r.owner }) },
    business: { sel: '*', map: ({ id, updated_at, ...r }) => r },
    products: { sel: '*,cst:food_product_costs(cost)', map: r => ({ name: r.name, price: r.price, image: r.image, off: r.off, ...(r.cst && { cost: r.cst.cost }) }) },
    clients: { sel: '*', map: r => ({ name: r.name, phone: r.phone, note: r.note, off: r.off, lim: r.debt_limit }) },
    moves: { sel: '*,cst:food_move_costs(cost,complete)', map: r => ({ k: r.kind, c: r.client_id || '', items: r.items, v: r.amount, s: r.status || '', d: r.day, m: r.method, n: r.note, by: r.created_by || '', t: Date.parse(r.created_at), x: r.voided, ...(r.cst && { cost: r.cst.cost, full: r.cst.complete }) }) }
  };
  const live = {}; let started = false;
  const sync = t => { const L = live[t]; if (!L) return Promise.resolve(); if (L.busy) { L.again = true; return L.busy }
    return L.busy = (async () => { do { L.again = false; const since = L.last && new Date(Date.parse(L.last) - 30000).toISOString(); let n = 0, changed = !L.loaded;
      for (;;) { let q = sb.from('food_' + t).select(T[t].sel).order('updated_at').order('id').range(n, n + 999); if (since) q = q.gte('updated_at', since);
        const rows = await ok(q); for (const r of rows) { if (L.seen.get(r.id) !== r.updated_at) { L.seen.set(r.id, r.updated_at); L.map.set(String(r.id), T[t].map(r)); changed = true } if (!L.last || r.updated_at > L.last) L.last = r.updated_at }
        n += rows.length; if (rows.length < 1000) break }
      L.loaded = true; L.state(true); if (changed) L.next(L.map) } while (L.again) })().catch(() => { L.state(false) }).finally(() => { L.busy = null }) };
  const syncAll = () => Promise.all(Object.keys(live).map(sync));
  // Llama a next(Map) en cada cambio y a state(bool) según haya o no conexión.
  function watch(t, next, state) { live[t] = { map: new Map, seen: new Map, next, state }; sync(t);
    if (!started) { started = true; const tick = () => { if (!document.hidden) syncAll() };
      setInterval(tick, 12000); document.addEventListener('visibilitychange', tick); addEventListener('online', tick);
      setInterval(async () => { if (document.hidden) return; try { if (!await auth.session()) onOut() } catch {} }, 120000) }
    return () => { delete live[t] } }
  // ---- guardar
  const after = async (t, q) => { const r = await ok(q); await sync(t); return r };
  const changed = async (t, q) => { const r = await ok(q.select('id')); if (!r.length) fail({ code: '42501' }); await sync(t) };
  const F = { d: 'day', v: 'amount', s: 'status', n: 'note', x: 'voided' };
  const save = {
    insert: (t, id, d) => after(t, sb.from('food_' + t).upsert({ id, ...d }, { onConflict: 'id', ignoreDuplicates: true })),
    update: (t, id, d) => changed(t, sb.from('food_' + t).update(d).in('id', [].concat(id))),
    business: d => changed('business', sb.from('food_business').update(d).eq('id', true)),
    product: (id, d) => after('products', sb.rpc('food_guardar_producto', { p_id: id, p_name: d.name, p_price: d.price, p_cost: d.cost, p_image: d.image ?? null })),
    // Con pago parcial, la venta y su pago se guardan juntos: o quedan los dos o ninguno.
    move: (id, e, part) => {
      const row = (id, e) => ({ id, kind: e.k, client_id: e.c || null, items: e.items || [], amount: e.v, status: e.k === 'v' ? e.s : null, day: e.d, method: e.m || '', note: e.n || '' });
      return after('moves', sb.from('food_moves').upsert([row(id, e), ...(part ? [row(id + 'p', { k: 'a', c: e.c, v: part, d: e.d })] : [])], { onConflict: 'id', ignoreDuplicates: true }));
    },
    editMove: (id, ch) => save.update('moves', id, Object.fromEntries(Object.entries(ch).filter(([k]) => F[k]).map(([k, v]) => [F[k], v])))
  };
  // ---- fotos
  const photos = {
    async upload(blob) {
      let r, d; try { r = await fetch(url + '/functions/v1/food-fotos', { method: 'POST', body: blob, headers: { apikey: key, 'x-food-token': token, 'content-type': 'image/jpeg' } }); d = await r.json() } catch { throw { say: 'No se pudo subir la foto. Revisa tu conexión e intenta de nuevo.' } }
      if (!r.ok || !d.id) throw { say: typeof d.error === 'string' ? d.error : 'No se pudo subir la foto. Intenta de nuevo.' }; return d.id
    },
    remove(id) { fetch(url + '/functions/v1/food-fotos?id=' + encodeURIComponent(id), { method: 'DELETE', headers: { apikey: key, 'x-food-token': token } }).catch(() => {}) },
    url: id => url + '/storage/v1/object/public/food_fotos/' + id
  };
  return { ready, auth, cover, mine, platform, team, watch, save, photos };
})();
