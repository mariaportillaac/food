// Conexión con Supabase: sesión, datos en vivo, fotos y cuentas.
window.backend = (() => {
  const { url, key } = window.VENTAS_CONFIG || {}, ready = !!(url && key);
  const sb = ready ? supabase.createClient(url, key, { auth: { storageKey: 'food-sesion' } }) : null;
  const fail = e => {
    if (e?.say) throw e;
    const code = e?.code || '', st = e?.status;
    if (code === '42501' || st === 401 || st === 403) throw { code: 'invalid_argument' };
    if (/^2[23]/.test(code)) throw { say: 'Revisa los datos: hay un valor que no es válido.' };
    throw { code: 'unavailable' };
  };
  const ok = async q => { let r; try { r = await q } catch (e) { fail(e) } if (r.error) fail({ code: r.error.code, status: r.status }); return r.data };
  const email = u => u.includes('@') ? u.trim() : u.trim().toLowerCase() + '@food.usuarios.invalid';
  // ---- sesión
  const auth = {
    async session() { const { data } = await sb.auth.getSession(); return data.session?.user.id || null },
    async signIn(user, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email(user), password });
      if (error) throw { say: error.status === 429 ? 'Demasiados intentos. Espera unos minutos.' : error.code === 'invalid_credentials' ? 'El usuario o la contraseña no coinciden.' : 'No se pudo entrar. Revisa tu conexión e intenta de nuevo.' };
    },
    async signOut() { await sb.auth.signOut({ scope: 'local' }) },
    async password(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw { say: error.code === 'same_password' ? 'Escribe una contraseña distinta a la actual.' : 'No se pudo cambiar. Usa al menos 8 caracteres, o sal y vuelve a entrar.' };
    },
    onOut(f) { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') f() }) }
  };
  const cover = async () => { const { data } = await sb.rpc('food_portada'); return data || {} };
  const team = async body => {
    const { data, error } = await sb.functions.invoke('food-cuentas', { body });
    if (error) { let m; try { m = (await error.context.json()).error } catch {} throw { say: typeof m === 'string' ? m : 'No se pudo conectar para guardar la cuenta. Intenta de nuevo.' } }
    await sync('profiles'); return data;
  };
  // ---- tablas en vivo: nada se borra, así que basta pedir lo cambiado desde la última vez
  const T = {
    profiles: { sel: 'id,name,username,role,active,owner,updated_at', map: r => ({ name: r.name, username: r.username, role: r.role, active: r.active, owner: r.owner }) },
    business: { sel: '*', map: ({ id, updated_at, ...r }) => r },
    products: { sel: '*,cst:food_product_costs(cost)', map: r => ({ name: r.name, price: r.price, image: r.image, off: r.off, ...(r.cst && { cost: r.cst.cost }) }) },
    clients: { sel: '*', map: r => ({ name: r.name, phone: r.phone, note: r.note, off: r.off }) },
    moves: { sel: '*,cst:food_move_costs(cost,complete)', map: r => ({ k: r.kind, c: r.client_id || '', items: r.items, v: r.amount, s: r.status || '', d: r.day, m: r.method, n: r.note, by: r.created_by || '', t: Date.parse(r.created_at), x: r.voided, ...(r.cst && { cost: r.cst.cost, full: r.cst.complete }) }) }
  };
  const live = {}; let channel;
  const sync = t => { const L = live[t]; if (!L) return Promise.resolve(); if (L.busy) { L.again = true; return L.busy }
    return L.busy = (async () => { do { L.again = false; const since = L.last && new Date(Date.parse(L.last) - 30000).toISOString(); let n = 0, changed = !L.loaded;
      for (;;) { let q = sb.from('food_' + t).select(T[t].sel).order('updated_at').order('id').range(n, n + 999); if (since) q = q.gte('updated_at', since);
        const rows = await ok(q); for (const r of rows) { if (L.seen.get(r.id) !== r.updated_at) { L.seen.set(r.id, r.updated_at); L.map.set(String(r.id), T[t].map(r)); changed = true } if (!L.last || r.updated_at > L.last) L.last = r.updated_at }
        n += rows.length; if (rows.length < 1000) break }
      L.loaded = true; L.state(true); if (changed) L.next(L.map) } while (L.again) })().catch(() => { L.state(false) }).finally(() => { L.busy = null }) };
  const syncAll = () => Promise.all(Object.keys(live).map(sync));
  const timers = {}, soon = t => { clearTimeout(timers[t]); timers[t] = setTimeout(() => sync(t), 120) };
  // Llama a next(Map) en cada cambio y a state(bool) según haya o no conexión.
  function watch(t, next, state) { live[t] = { map: new Map, seen: new Map, next, state }; sync(t);
    if (!channel) { channel = sb.channel('food'); for (const k in T) channel.on('postgres_changes', { event: '*', schema: 'public', table: 'food_' + k }, () => soon(k)); channel.subscribe(s => { if (s === 'SUBSCRIBED') syncAll() });
      setInterval(() => { if (!document.hidden) syncAll() }, 45000); document.addEventListener('visibilitychange', () => { if (!document.hidden) syncAll() }); addEventListener('online', syncAll) }
    return () => { delete live[t] } }
  // ---- guardar
  const after = async (t, q) => { const r = await ok(q); await sync(t); return r };
  const changed = async (t, q) => { const r = await ok(q.select('id')); if (!r.length) fail({ code: '42501' }); await sync(t) };
  const F = { d: 'day', v: 'amount', s: 'status', n: 'note', x: 'voided' };
  const save = {
    insert: (t, id, d) => after(t, sb.from('food_' + t).upsert({ id, ...d }, { onConflict: 'id', ignoreDuplicates: true })),
    update: (t, id, d) => changed(t, sb.from('food_' + t).update(d).eq('id', id)),
    business: d => changed('business', sb.from('food_business').update(d).eq('id', true)),
    product: (id, d) => after('products', sb.rpc('food_guardar_producto', { p_id: id, p_name: d.name, p_price: d.price, p_cost: d.cost, p_image: d.image ?? null })),
    move: (id, e) => save.insert('moves', id, { kind: e.k, client_id: e.c || null, items: e.items || [], amount: e.v, status: e.k === 'v' ? e.s : null, day: e.d, method: e.m || '', note: e.n || '' }),
    editMove: (id, ch) => save.update('moves', id, Object.fromEntries(Object.entries(ch).filter(([k]) => F[k]).map(([k, v]) => [F[k], v])))
  };
  // ---- fotos
  const photos = {
    async upload(blob) { const id = crypto.randomUUID(); const { error } = await sb.storage.from('food_fotos').upload(id, blob, { contentType: 'image/jpeg', cacheControl: '31536000' }); if (error) throw { say: 'No se pudo subir la foto. Intenta de nuevo.' }; return id },
    remove(id) { sb.storage.from('food_fotos').remove([id]).catch(() => {}) },
    url: id => url + '/storage/v1/object/public/food_fotos/' + id
  };
  return { ready, auth, cover, team, watch, save, photos };
})();
