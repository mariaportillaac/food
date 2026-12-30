-- Food: varios negocios con suscripción. Cada uno ve solo sus datos.
-- Todo lo que ya existe queda como el negocio principal; no se borra nada y tus registros conservan sus valores.
-- Solo toca objetos food_ y el esquema food_private. Se ejecuta una sola vez: si algo falla, no se aplica nada.
begin;
set local lock_timeout = '10s';

do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'food_users' and column_name = 'biz') then
    raise exception 'Este script ya se había ejecutado. No hace falta repetirlo.';
  end if;
  if (select count(*) from public.food_users where owner) <> 1 or (select count(*) from public.food_business) <> 1 then
    raise exception 'Se esperaba un solo negocio con su dueña. No se cambió nada.';
  end if;
end $$;

-- Incluye el cambio de la cuenta bancaria, por si aún no se ejecutó.
alter table public.food_business add column if not exists bank text not null default '' check (length(bank) <= 500);
grant update (bank) on public.food_business to anon;

-- El negocio pasa a identificarse por biz (id queda siempre en true, como lo usa el aplicativo).
alter table public.food_business add column biz uuid not null default gen_random_uuid();
alter table public.food_business drop constraint food_business_pkey;
alter table public.food_business add primary key (biz);

alter table public.food_users add column platform boolean not null default false;  -- quien administra las suscripciones
do $$ declare v uuid; t text; begin
  select biz into v from public.food_business;
  foreach t in array array['food_users', 'food_products', 'food_clients', 'food_moves'] loop
    execute format('alter table public.%I add column biz uuid not null default %L references public.food_business(biz)', t, v);
  end loop;
  execute format('alter table food_private.codigos add column biz uuid not null default %L references public.food_business(biz) on delete cascade', v);
end $$;
update public.food_users set platform = true where owner;

drop index public.food_una_sola_duena;
create unique index food_una_duena_por_negocio on public.food_users (biz) where owner;
create index food_users_biz on public.food_users (biz);
create index food_products_biz on public.food_products (biz);
create index food_moves_biz on public.food_moves (biz, updated_at, id);
alter table public.food_clients add constraint food_clients_biz_id unique (biz, id);
alter table public.food_moves add constraint food_moves_cliente_del_negocio foreign key (biz, client_id) references public.food_clients (biz, id);

-- Suscripciones. Un negocio sin fila aquí (el principal) no vence.
create table public.food_subscriptions (
  biz uuid primary key references public.food_business(biz) on delete cascade,
  price integer check (price between 0 and 1000000000),
  until date,
  suspended boolean not null default false,
  note text not null default '' check (length(note) <= 200),
  created_at timestamptz not null default now()
);
create table public.food_subscription_payments (
  id bigint generated always as identity primary key,
  biz uuid not null references public.food_business(biz) on delete cascade,
  amount integer not null check (amount > 0 and amount <= 1000000000),
  day date not null,
  until date,
  created_at timestamptz not null default now()
);
create index food_subscription_payments_biz on public.food_subscription_payments (biz);
alter table public.food_subscriptions enable row level security;
alter table public.food_subscription_payments enable row level security;
revoke all on public.food_subscriptions, public.food_subscription_payments from anon, authenticated;  -- solo por las funciones de abajo

create function food_private.biz() returns uuid language sql stable security definer set search_path = '' as
$$ select biz from public.food_users where id = food_private.uid() $$;
create function food_private.estado(p_biz uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select case when suspended then 'suspendida' when until < (now() at time zone 'America/Guayaquil')::date then 'vencida' end
                   from public.food_subscriptions where biz = p_biz), 'activa') $$;
create function food_private.plataforma() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_users where id = food_private.uid() and active and platform) $$;
create or replace function food_private.activo() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_users where id = food_private.uid() and active and food_private.estado(biz) = 'activa') $$;
create or replace function food_private.admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_users where id = food_private.uid() and active and role = 'admin' and food_private.estado(biz) = 'activa') $$;
revoke all on function food_private.biz(), food_private.estado(uuid), food_private.plataforma() from public, anon, authenticated;
grant execute on function food_private.biz() to anon, service_role;

-- Los registros nuevos toman el negocio de la sesión; la API no permite elegirlo.
alter table public.food_products alter column biz set default food_private.biz();
alter table public.food_clients alter column biz set default food_private.biz();
alter table public.food_moves alter column biz set default food_private.biz();
alter table public.food_users alter column biz drop default;

-- Cada regla exige, además de lo anterior, que el registro sea del mismo negocio.
alter policy leer on public.food_users using (id = (select food_private.uid()) or ((select food_private.activo()) and biz = (select food_private.biz())));
alter policy cambiar on public.food_users using ((select food_private.admin()) and biz = (select food_private.biz())) with check ((select food_private.admin()) and biz = (select food_private.biz()));
alter policy leer on public.food_business using ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy cambiar on public.food_business using ((select food_private.admin()) and biz = (select food_private.biz())) with check ((select food_private.admin()) and biz = (select food_private.biz()));
alter policy leer on public.food_products using ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy crear on public.food_products with check ((select food_private.admin()) and biz = (select food_private.biz()));
alter policy cambiar on public.food_products using ((select food_private.admin()) and biz = (select food_private.biz())) with check ((select food_private.admin()) and biz = (select food_private.biz()));
alter policy leer on public.food_clients using ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy crear on public.food_clients with check ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy cambiar on public.food_clients using ((select food_private.activo()) and biz = (select food_private.biz())) with check ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy leer on public.food_moves using ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy crear on public.food_moves with check ((select food_private.activo()) and biz = (select food_private.biz()));
alter policy cambiar on public.food_moves using ((select food_private.admin()) and biz = (select food_private.biz())) with check ((select food_private.admin()) and biz = (select food_private.biz()));
alter policy leer on public.food_product_costs using ((select food_private.admin()) and exists (select 1 from public.food_products p where p.id = product_id and p.biz = (select food_private.biz())));
alter policy crear on public.food_product_costs with check ((select food_private.admin()) and exists (select 1 from public.food_products p where p.id = product_id and p.biz = (select food_private.biz())));
alter policy cambiar on public.food_product_costs using ((select food_private.admin()) and exists (select 1 from public.food_products p where p.id = product_id and p.biz = (select food_private.biz())))
  with check ((select food_private.admin()) and exists (select 1 from public.food_products p where p.id = product_id and p.biz = (select food_private.biz())));
alter policy leer on public.food_move_costs using ((select food_private.admin()) and exists (select 1 from public.food_moves m where m.id = move_id and m.biz = (select food_private.biz())));

create or replace function food_private.costo_venta() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'v' then
    insert into public.food_move_costs (move_id, cost, complete)
    select new.id, coalesce(sum(c.cost), 0), count(*) = count(c.cost)
    from jsonb_array_elements(new.items) i
    left join (public.food_product_costs c join public.food_products p on p.id = c.product_id and p.biz = new.biz) on c.product_id = i->>'p';
  end if;
  return new;
end $$;

-- Cuentas
drop function food_private.crear(text, text, text, text, boolean);
create function food_private.crear(p_biz uuid, p_name text, p_username text, p_clave text, p_role text, p_owner boolean) returns json
language plpgsql set search_path = '' as $$
declare v_name text := trim(coalesce(p_name, '')); v_user text := lower(trim(coalesce(p_username, ''))); v_id uuid;
begin
  if length(v_name) not between 1 and 60 then return json_build_object('error', 'Escribe el nombre.'); end if;
  if v_user !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then return json_build_object('error', 'El usuario lleva de 3 a 30 letras sin tilde o números, sin espacios.'); end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  insert into public.food_users (biz, name, username, role, active, owner)
  values (p_biz, v_name, v_user, case when p_role = 'admin' then 'admin' else 'seller' end, true, p_owner)
  on conflict (username) do nothing returning id into v_id;
  if v_id is null then return json_build_object('error', 'Ese usuario ya existe. Elige otro.'); end if;
  perform food_private.poner_clave(v_id, p_clave);
  return json_build_object('id', v_id);
end $$;
revoke all on function food_private.crear(uuid, text, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.food_crear_usuario(p_name text, p_username text, p_clave text, p_role text) returns json language plpgsql security definer set search_path = '' as $$
begin
  if not food_private.admin() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return food_private.crear(food_private.biz(), p_name, p_username, p_clave, p_role, false);
end $$;
create or replace function public.food_cambiar_clave(p_id uuid, p_clave text) returns json language plpgsql security definer set search_path = '' as $$
begin
  if not food_private.admin() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  if not exists (select 1 from public.food_users where id = p_id and biz = food_private.biz() and not owner and id <> food_private.uid()) then
    return json_build_object('error', 'Esa persona cambia su contraseña desde Mi cuenta.');
  end if;
  perform food_private.poner_clave(p_id, p_clave);
  return json_build_object('ok', true);
end $$;
create or replace function public.food_activar(p_codigo text, p_name text, p_username text, p_clave text) returns json language plpgsql security definer set search_path = '' as $$
declare v_h text := food_private.huella(regexp_replace(upper(coalesce(p_codigo, '')), '[^A-Z0-9]', '', 'g')); v_owner uuid; v_biz uuid; r json;
begin
  select biz into v_biz from food_private.codigos where huella = v_h and usado is null and vence > now() for update;
  if not found then return json_build_object('error', 'El código no es válido o ya se usó.'); end if;
  if not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  select id into v_owner from public.food_users where owner and biz = v_biz;
  if v_owner is null then
    r := food_private.crear(v_biz, p_name, p_username, p_clave, 'admin', true);
    if r->>'error' is not null then return r; end if;
    v_owner := (r->>'id')::uuid;
  else
    perform food_private.poner_clave(v_owner, p_clave);
  end if;
  update food_private.codigos set usado = now() where huella = v_h;
  return food_private.abrir_sesion(v_owner);
end $$;
-- La portada es la del negocio de la sesión. Sin sesión no se muestra ninguno.
create or replace function public.food_portada() returns json language sql stable security definer set search_path = '' as
$$ select json_build_object('name', name, 'sub', sub, 'color', color, 'logo', logo) from public.food_business where biz = food_private.biz() $$;

-- Suscripciones: qué ve cada negocio y qué administra la cuenta principal
create function public.food_mi_negocio() returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('name', b.name, 'state', food_private.estado(u.biz), 'platform', u.platform and u.active,
    'until', case when u.role = 'admin' then s.until end)
  from public.food_users u join public.food_business b on b.biz = u.biz left join public.food_subscriptions s on s.biz = u.biz
  where u.id = food_private.uid() $$;
create function public.food_negocios() returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not food_private.plataforma() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return (select coalesce(json_agg(json_build_object('biz', s.biz, 'name', b.name, 'phone', b.phone, 'owner', u.name, 'username', u.username,
      'price', s.price, 'until', s.until, 'suspended', s.suspended, 'state', food_private.estado(s.biz), 'note', s.note,
      'users', (select count(*) from public.food_users x where x.biz = s.biz and x.active),
      'payments', (select coalesce(json_agg(json_build_object('amount', p.amount, 'day', p.day, 'until', p.until) order by p.day desc, p.id desc), '[]')
                   from public.food_subscription_payments p where p.biz = s.biz)) order by b.name), '[]')
    from public.food_subscriptions s join public.food_business b on b.biz = s.biz left join public.food_users u on u.biz = s.biz and u.owner);
end $$;
create function public.food_crear_negocio(p_negocio text, p_name text, p_username text, p_clave text, p_price integer, p_until date) returns json
language plpgsql security definer set search_path = '' as $$
declare v uuid; r json;
begin
  if not food_private.plataforma() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if length(trim(coalesce(p_negocio, ''))) not between 1 and 60 then return json_build_object('error', 'Escribe el nombre del negocio.'); end if;
  insert into public.food_business (name) values (trim(p_negocio)) returning biz into v;
  r := food_private.crear(v, p_name, p_username, p_clave, 'admin', true);
  if r->>'error' is not null then delete from public.food_business where biz = v; return r; end if;
  insert into public.food_subscriptions (biz, price, until) values (v, p_price, p_until);
  return json_build_object('biz', v);
end $$;
create function public.food_suscripcion(p_biz uuid, p_price integer, p_until date, p_suspended boolean, p_note text, p_clave text) returns json
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if not food_private.plataforma() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if p_clave is not null and not food_private.clave_valida(p_clave) then return json_build_object('error', 'La contraseña debe tener entre 8 y 72 caracteres.'); end if;
  update public.food_subscriptions set price = p_price, until = p_until, suspended = coalesce(p_suspended, false), note = coalesce(p_note, '') where biz = p_biz;
  if not found then return json_build_object('error', 'Ese negocio no existe.'); end if;
  if p_clave is not null then
    select id into v_owner from public.food_users where biz = p_biz and owner;
    perform food_private.poner_clave(v_owner, p_clave);
  end if;
  return json_build_object('ok', true);
end $$;
create function public.food_cobro(p_biz uuid, p_amount integer, p_day date, p_until date) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not food_private.plataforma() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  update public.food_subscriptions set until = p_until, suspended = false where biz = p_biz;
  if not found then return json_build_object('error', 'Ese negocio no existe.'); end if;
  insert into public.food_subscription_payments (biz, amount, day, until) values (p_biz, p_amount, p_day, p_until);
  return json_build_object('ok', true);
end $$;
revoke all on function public.food_mi_negocio(), public.food_negocios(), public.food_crear_negocio(text,text,text,text,integer,date),
  public.food_suscripcion(uuid,integer,date,boolean,text,text), public.food_cobro(uuid,integer,date,date) from public, anon, authenticated;
grant execute on function public.food_mi_negocio(), public.food_negocios(), public.food_crear_negocio(text,text,text,text,integer,date),
  public.food_suscripcion(uuid,integer,date,boolean,text,text), public.food_cobro(uuid,integer,date,date) to anon;

notify pgrst, 'reload schema';
commit;
