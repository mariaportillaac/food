-- Food usa su propia tabla de usuarios. Deja de depender de Supabase Auth (auth.users),
-- que pertenece a los otros aplicativos del proyecto.
-- La sesión viaja en el encabezado x-food-token; aquí solo se guarda su huella.
alter table public.food_profiles drop constraint food_profiles_id_fkey;
alter table public.food_profiles alter column id set default gen_random_uuid();
alter table public.food_profiles rename to food_users;
alter table public.food_users add constraint food_users_username_formato check (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');

create table food_private.claves (
  user_id uuid primary key references public.food_users(id) on delete cascade,
  hash text not null,
  fallos integer not null default 0,
  bloqueada_hasta timestamptz
);
create table food_private.sesiones (
  huella text primary key,
  user_id uuid not null references public.food_users(id) on delete cascade,
  vence timestamptz not null default now() + interval '30 days'
);
create index sesiones_user on food_private.sesiones (user_id);
alter table food_private.claves enable row level security;
alter table food_private.sesiones enable row level security;

create function food_private.huella(p text) returns text language sql immutable set search_path = '' as
$$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create function food_private.mi_huella() returns text language sql stable set search_path = '' as
$$ select food_private.huella(nullif(nullif(current_setting('request.headers', true), '')::json->>'x-food-token', '')) $$;
create function food_private.uid() returns uuid language sql stable security definer set search_path = '' as
$$ select user_id from food_private.sesiones where huella = food_private.mi_huella() and vence > now() $$;
create or replace function food_private.activo() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_users where id = food_private.uid() and active) $$;
create or replace function food_private.admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_users where id = food_private.uid() and active and role = 'admin') $$;

create or replace function food_private.cuida_cuentas() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.role, new.active) is distinct from (old.role, old.active) then
    if old.owner then raise exception 'La cuenta dueña no se puede limitar' using errcode = '42501'; end if;
    if old.id = food_private.uid() then raise exception 'No puedes cambiar tu propio permiso' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create or replace function food_private.quien_anula() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.voided is distinct from old.voided then new.voided_by := food_private.uid(); end if;
  return new;
end $$;
alter table public.food_moves alter column created_by set default food_private.uid();

-- Contraseñas y sesiones
create function food_private.clave_valida(p text) returns boolean language sql immutable set search_path = '' as
$$ select coalesce(length(p) >= 8 and octet_length(p) <= 72, false) $$;
create function food_private.poner_clave(p_user uuid, p_clave text) returns void language sql set search_path = '' as $$
  insert into food_private.claves (user_id, hash) values (p_user, extensions.crypt(p_clave, extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set hash = excluded.hash, fallos = 0, bloqueada_hasta = null;
  delete from food_private.sesiones where user_id = p_user;
$$;
create function food_private.abrir_sesion(p_user uuid) returns json language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from food_private.sesiones where vence < now();
  insert into food_private.sesiones (huella, user_id) values (food_private.huella(t), p_user);
  return json_build_object('token', t);
end $$;
create function food_private.crear(p_name text, p_username text, p_clave text, p_role text, p_owner boolean) returns json
language plpgsql set search_path = '' as $$
declare v_name text := trim(coalesce(p_name, '')); v_user text := lower(trim(coalesce(p_username, ''))); v_id uuid;
begin
  if length(v_name) not between 1 and 60 then return json_build_object('error', 'Escribe el nombre.'); end if;
  if v_user !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then return json_build_object('error', 'El usuario lleva de 3 a 30 letras sin tilde o números, sin espacios.'); end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  insert into public.food_users (name, username, role, active, owner)
  values (v_name, v_user, case when p_role = 'admin' then 'admin' else 'seller' end, true, p_owner)
  on conflict (username) do nothing returning id into v_id;
  if v_id is null then return json_build_object('error', 'Ese usuario ya existe. Elige otro.'); end if;
  perform food_private.poner_clave(v_id, p_clave);
  return json_build_object('id', v_id);
end $$;

-- Lo que el aplicativo puede llamar
create function public.food_entrar(p_username text, p_clave text) returns json language plpgsql security definer set search_path = '' as $$
declare c food_private.claves; v_n integer;
begin
  if octet_length(coalesce(p_clave, '')) > 72 then return json_build_object('error', 'El usuario o la contraseña no coinciden.'); end if;
  select k.* into c from food_private.claves k join public.food_users u on u.id = k.user_id
   where u.username = lower(trim(p_username)) for update of k;
  if c.user_id is null then
    perform extensions.crypt(coalesce(p_clave, ''), extensions.gen_salt('bf', 10));  -- mismo tiempo exista o no el usuario
    return json_build_object('error', 'El usuario o la contraseña no coinciden.');
  end if;
  if c.bloqueada_hasta > now() then return json_build_object('error', 'Demasiados intentos. Espera unos minutos.'); end if;
  if c.hash = extensions.crypt(coalesce(p_clave, ''), c.hash) then
    update food_private.claves set fallos = 0, bloqueada_hasta = null where user_id = c.user_id;
    return food_private.abrir_sesion(c.user_id);
  end if;
  v_n := c.fallos + 1;
  update food_private.claves set fallos = v_n, bloqueada_hasta = case when v_n % 6 = 0 then now() + interval '5 minutes' end where user_id = c.user_id;
  return json_build_object('error', 'El usuario o la contraseña no coinciden.');
end $$;
-- Dice quién tiene la sesión y la mantiene viva mientras se use.
create function public.food_yo() returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := food_private.uid();
begin
  if v is not null then
    update food_private.sesiones set vence = now() + interval '30 days' where huella = food_private.mi_huella() and vence < now() + interval '29 days';
  end if;
  return v;
end $$;
create function public.food_salir() returns void language sql security definer set search_path = '' as
$$ delete from food_private.sesiones where huella = food_private.mi_huella() $$;
create function public.food_mi_clave(p_actual text, p_nueva text) returns json language plpgsql security definer set search_path = '' as $$
declare v uuid := food_private.uid(); c food_private.claves;
begin
  if v is null then return json_build_object('error', 'Vuelve a entrar con tu cuenta.'); end if;
  if not food_private.clave_valida(p_nueva) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  select * into c from food_private.claves where user_id = v for update;
  if c.bloqueada_hasta > now() then return json_build_object('error', 'Demasiados intentos. Espera unos minutos.'); end if;
  if octet_length(coalesce(p_actual, '')) > 72 or c.hash <> extensions.crypt(coalesce(p_actual, ''), c.hash) then
    update food_private.claves set fallos = c.fallos + 1, bloqueada_hasta = case when (c.fallos + 1) % 6 = 0 then now() + interval '5 minutes' end where user_id = v;
    return json_build_object('error', 'La contraseña actual no es correcta.');
  end if;
  perform food_private.poner_clave(v, p_nueva);
  return food_private.abrir_sesion(v);
end $$;
create function public.food_crear_usuario(p_name text, p_username text, p_clave text, p_role text) returns json language plpgsql security definer set search_path = '' as $$
begin
  if not food_private.admin() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return food_private.crear(p_name, p_username, p_clave, p_role, false);
end $$;
create function public.food_cambiar_clave(p_id uuid, p_clave text) returns json language plpgsql security definer set search_path = '' as $$
begin
  if not food_private.admin() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  if not exists (select 1 from public.food_users where id = p_id and not owner and id <> food_private.uid()) then
    return json_build_object('error', 'Esa persona cambia su contraseña desde Mi cuenta.');
  end if;
  perform food_private.poner_clave(p_id, p_clave);
  return json_build_object('ok', true);
end $$;
-- Con un código de un solo uso se crea la cuenta dueña o se recupera su contraseña.
create function public.food_activar(p_codigo text, p_name text, p_username text, p_clave text) returns json language plpgsql security definer set search_path = '' as $$
declare v_h text := food_private.huella(regexp_replace(upper(coalesce(p_codigo, '')), '[^A-Z0-9]', '', 'g')); v_owner uuid; r json;
begin
  perform 1 from food_private.codigos where huella = v_h and usado is null and vence > now() for update;
  if not found then return json_build_object('error', 'El código no es válido o ya se usó.'); end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  select id into v_owner from public.food_users where owner;
  if v_owner is null then
    r := food_private.crear(p_name, p_username, p_clave, 'admin', true);
    if r->>'error' is not null then return r; end if;
    v_owner := (r->>'id')::uuid;
  else
    perform food_private.poner_clave(v_owner, p_clave);
  end if;
  update food_private.codigos set usado = now() where huella = v_h;
  return food_private.abrir_sesion(v_owner);
end $$;
create function public.food_es_admin() returns boolean language sql stable security invoker set search_path = '' as
$$ select food_private.admin() $$;
drop function public.food_codigo(text, boolean);

-- Permisos: el aplicativo entra con la clave publicable (rol anon) y la sesión decide.
-- Los usuarios de los otros aplicativos (rol authenticated) no tienen ningún permiso aquí.
revoke all on public.food_users, public.food_business, public.food_products, public.food_product_costs, public.food_clients, public.food_moves, public.food_move_costs from anon, authenticated;
-- los permisos por columna se quitan aparte
revoke update (name, role, active) on public.food_users from authenticated;
revoke update (name, sub, color, phone, addr, currency, cc, foot, logo) on public.food_business from authenticated;
revoke insert (id, name, price, image), update (name, price, image, off) on public.food_products from authenticated;
revoke insert (id, name, phone, note), update (name, phone, note, off) on public.food_clients from authenticated;
revoke insert (id, kind, client_id, items, amount, status, day, method, note), update (amount, status, day, note, voided) on public.food_moves from authenticated;
revoke all on schema food_private from authenticated;
revoke all on all functions in schema food_private from public, anon, authenticated;
revoke all on function public.food_guardar_producto(text,text,integer,integer,text), public.food_portada(), public.food_entrar(text,text), public.food_yo(), public.food_salir(),
  public.food_mi_clave(text,text), public.food_crear_usuario(text,text,text,text), public.food_cambiar_clave(uuid,text), public.food_activar(text,text,text,text), public.food_es_admin() from public, anon, authenticated;

grant usage on schema food_private to anon;
grant execute on function food_private.uid(), food_private.activo(), food_private.admin(), food_private.mi_huella(), food_private.huella(text) to anon, service_role;
grant execute on function public.food_guardar_producto(text,text,integer,integer,text), public.food_portada(), public.food_entrar(text,text), public.food_yo(), public.food_salir(),
  public.food_mi_clave(text,text), public.food_crear_usuario(text,text,text,text), public.food_cambiar_clave(uuid,text), public.food_activar(text,text,text,text) to anon;
grant execute on function public.food_es_admin() to service_role;
grant select on public.food_users, public.food_business, public.food_products, public.food_product_costs, public.food_clients, public.food_moves, public.food_move_costs to anon;
grant update (name, role, active) on public.food_users to anon;
grant update (name, sub, color, phone, addr, currency, cc, foot, logo) on public.food_business to anon;
grant insert (id, name, price, image), update (name, price, image, off) on public.food_products to anon;
grant insert, update on public.food_product_costs to anon;
grant insert (id, name, phone, note), update (name, phone, note, off) on public.food_clients to anon;
grant insert (id, kind, client_id, items, amount, status, day, method, note), update (amount, status, day, note, voided) on public.food_moves to anon;

drop policy leer on public.food_users;
create policy leer on public.food_users for select to anon using (id = (select food_private.uid()) or (select food_private.activo()));
do $$ declare r record; begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' and tablename in ('food_users','food_business','food_products','food_product_costs','food_clients','food_moves','food_move_costs') and roles = '{authenticated}' loop
    execute format('alter policy %I on public.%I to anon', r.policyname, r.tablename);
  end loop; end $$;

-- Las fotos se suben por la función food-fotos, que comprueba la sesión.
drop policy food_fotos_leer on storage.objects;
drop policy food_fotos_subir on storage.objects;
drop policy food_fotos_borrar on storage.objects;
-- Los cambios se consultan por la API; ya no se usan los avisos de tablas.
alter publication supabase_realtime drop table public.food_users, public.food_business, public.food_products, public.food_clients, public.food_moves;
