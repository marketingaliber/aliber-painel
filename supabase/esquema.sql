-- Aliber Painel (Supabase, projeto aliber-painel / xxtixolgcabdrbkzrzqu)
-- lojas (clientes), quem acessa cada loja, administradores (Aliber) e vendas.
-- O app local de cada loja manda as vendas pela função receber_vendas (o código da loja é a credencial).
-- Cliente vê só as lojas dele; a Aliber (admins) vê todas. Ninguém grava direto nas tabelas:
-- as tabelas só têm regra de LEITURA (RLS); toda gravação passa pelas funções abaixo.

create table if not exists public.lojas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criado_em timestamptz not null default now()
);
alter table public.lojas enable row level security;
alter table public.lojas add column if not exists empresa_pdv text;
alter table public.lojas add column if not exists token_hash text unique;
alter table public.lojas add column if not exists ultimo_envio timestamptz;
alter table public.lojas add column if not exists ultima_venda date;
alter table public.lojas add column if not exists versao_app text;
alter table public.lojas add column if not exists nomes_formas jsonb not null default '{}'::jsonb;
alter table public.lojas add column if not exists ativa boolean not null default true;

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  criado_em timestamptz not null default now()
);
create table if not exists public.acessos (
  user_id uuid not null references auth.users(id) on delete cascade,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  email text,
  criado_em timestamptz not null default now(),
  primary key (user_id, loja_id)
);
create index if not exists acessos_loja on public.acessos(loja_id);

create table if not exists public.vendas (
  loja_id uuid not null references public.lojas(id) on delete cascade,
  id text not null,
  dia date not null,
  hora smallint,
  dt text,
  num text,
  caixa text,
  tipo smallint,
  cancelada boolean not null default false,
  apagada boolean not null default false,
  aberta boolean not null default false,
  receb boolean not null default false,
  total double precision not null default 0,
  itens double precision not null default 0,
  entrega double precision not null default 0,
  servico double precision not null default 0,
  acresc double precision not null default 0,
  desconto double precision not null default 0,
  custo double precision not null default 0,
  st text,
  fat boolean not null default false,
  modelo text,
  pags jsonb not null default '[]'::jsonb,
  prods jsonb not null default '[]'::jsonb,
  atualizado_em timestamptz not null default now(),
  primary key (loja_id, id)
);
create index if not exists vendas_loja_dia on public.vendas(loja_id, dia);

alter table public.admins enable row level security;
alter table public.acessos enable row level security;
alter table public.vendas enable row level security;

create or replace function public.eh_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.admins where user_id = auth.uid());
$$;
create or replace function public.minhas_lojas() returns setof uuid
language sql stable security definer set search_path = public as $$
  select loja_id from public.acessos where user_id = auth.uid();
$$;

create policy lojas_ver on public.lojas for select to authenticated
  using (public.eh_admin() or id in (select public.minhas_lojas()));
create policy vendas_ver on public.vendas for select to authenticated
  using (public.eh_admin() or loja_id in (select public.minhas_lojas()));
create policy acessos_ver on public.acessos for select to authenticated
  using (user_id = auth.uid() or public.eh_admin());
create policy admins_ver on public.admins for select to authenticated
  using (user_id = auth.uid() or public.eh_admin());

-- código da loja: guardado só o hash (sha256). O código aparece uma vez, na criação.
create or replace function public.hash_codigo(codigo text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(convert_to(upper(trim(coalesce(codigo,''))), 'UTF8'), 'sha256'), 'hex');
$$;

create or replace function public.criar_loja(p_nome text)
returns table(id uuid, nome text, codigo text)
language plpgsql security definer set search_path = public, extensions as $$
declare v_codigo text; v_id uuid;
begin
  if not public.eh_admin() then raise exception 'Somente a Aliber pode criar lojas.'; end if;
  if coalesce(trim(p_nome),'') = '' then raise exception 'Informe o nome da loja.'; end if;
  v_codigo := 'ALB-' || upper(encode(extensions.gen_random_bytes(12), 'hex'));
  insert into public.lojas(nome, token_hash) values (trim(p_nome), public.hash_codigo(v_codigo)) returning lojas.id into v_id;
  return query select v_id, trim(p_nome), v_codigo;
end $$;

create or replace function public.novo_codigo_loja(p_loja uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_codigo text;
begin
  if not public.eh_admin() then raise exception 'Somente a Aliber pode trocar o código.'; end if;
  v_codigo := 'ALB-' || upper(encode(extensions.gen_random_bytes(12), 'hex'));
  update public.lojas set token_hash = public.hash_codigo(v_codigo) where lojas.id = p_loja;
  if not found then raise exception 'Loja não encontrada.'; end if;
  return v_codigo;
end $$;

create or replace function public.editar_loja(p_loja uuid, p_nome text, p_ativa boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'Somente a Aliber pode editar lojas.'; end if;
  update public.lojas set nome = coalesce(nullif(trim(p_nome),''), nome), ativa = coalesce(p_ativa, ativa) where id = p_loja;
end $$;

-- Chamada pelo app local (sem login): o código da loja é a credencial.
-- p: { empresa, versaoApp, nomesFormas, ultimaVenda, vendas:[...], removidas:[ids] }
-- Vendas que sumiram do PDV+ (removidas) ficam marcadas como apagadas (saem das contas).
create or replace function public.receber_vendas(p_codigo text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_loja uuid; v_ativa boolean; v_nome text; v_n int := 0; v_rem int := 0; v_corte date;
begin
  select l.id, l.ativa, l.nome into v_loja, v_ativa, v_nome from public.lojas l where l.token_hash = public.hash_codigo(p_codigo);
  if v_loja is null then raise exception 'Código da loja inválido. Confira o código em Configurações > Painel online.'; end if;
  if not v_ativa then raise exception 'Esta loja está desativada no painel online.'; end if;
  if jsonb_array_length(coalesce(p->'vendas','[]'::jsonb)) > 2000 then raise exception 'Lote grande demais.'; end if;
  v_corte := (date_trunc('year', now() at time zone 'America/Sao_Paulo') - interval '1 year')::date;

  insert into public.vendas as t (loja_id, id, dia, hora, dt, num, caixa, tipo, cancelada, apagada, aberta, receb,
      total, itens, entrega, servico, acresc, desconto, custo, st, fat, modelo, pags, prods, atualizado_em)
  select v_loja, r.id, r.dia, r.hora, r.dt, r.num, r.caixa, r.tipo, coalesce(r.cancelada,false), coalesce(r.apagada,false),
         coalesce(r.aberta,false), coalesce(r.receb,false), coalesce(r.total,0), coalesce(r.itens,0), coalesce(r.entrega,0),
         coalesce(r.servico,0), coalesce(r.acresc,0), coalesce(r.desconto,0), coalesce(r.custo,0), r.st, coalesce(r.fat,false),
         r.modelo, coalesce(r.pags,'[]'::jsonb), coalesce(r.prods,'[]'::jsonb), now()
    from jsonb_to_recordset(coalesce(p->'vendas','[]'::jsonb)) as r(id text, dia date, hora smallint, dt text, num text, caixa text,
         tipo smallint, cancelada boolean, apagada boolean, aberta boolean, receb boolean, total double precision, itens double precision,
         entrega double precision, servico double precision, acresc double precision, desconto double precision, custo double precision,
         st text, fat boolean, modelo text, pags jsonb, prods jsonb)
   where r.id is not null and r.dia >= v_corte
  on conflict (loja_id, id) do update set dia = excluded.dia, hora = excluded.hora, dt = excluded.dt, num = excluded.num,
      caixa = excluded.caixa, tipo = excluded.tipo, cancelada = excluded.cancelada, apagada = excluded.apagada, aberta = excluded.aberta,
      receb = excluded.receb, total = excluded.total, itens = excluded.itens, entrega = excluded.entrega, servico = excluded.servico,
      acresc = excluded.acresc, desconto = excluded.desconto, custo = excluded.custo, st = excluded.st, fat = excluded.fat,
      modelo = excluded.modelo, pags = excluded.pags, prods = excluded.prods, atualizado_em = now();
  get diagnostics v_n = row_count;

  update public.vendas set apagada = true, atualizado_em = now()
   where loja_id = v_loja and id in (select jsonb_array_elements_text(coalesce(p->'removidas','[]'::jsonb)));
  get diagnostics v_rem = row_count;

  update public.lojas set ultimo_envio = now(),
         empresa_pdv = coalesce(nullif(p->>'empresa',''), empresa_pdv),
         versao_app = coalesce(p->>'versaoApp', versao_app),
         nomes_formas = coalesce(p->'nomesFormas', nomes_formas),
         ultima_venda = coalesce((p->>'ultimaVenda')::date, ultima_venda)
   where id = v_loja;
  return jsonb_build_object('ok', true, 'gravadas', v_n, 'removidas', v_rem, 'corte', v_corte, 'loja', v_loja, 'nome', v_nome);
end $$;

-- Visão geral da Aliber: uma linha por loja com os números do período.
create or replace function public.resumo_lojas(p_ini date, p_fim date)
returns table(id uuid, nome text, empresa_pdv text, ativa boolean, ultimo_envio timestamptz, ultima_venda date, versao_app text,
              qtd bigint, total double precision, fat_qtd bigint, fat_total double precision, acessos bigint, criado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'Somente a Aliber vê a visão geral.'; end if;
  return query
  select l.id, l.nome, l.empresa_pdv, l.ativa, l.ultimo_envio, l.ultima_venda, l.versao_app,
         coalesce(s.qtd,0)::bigint, coalesce(s.total,0)::double precision, coalesce(s.fat_qtd,0)::bigint, coalesce(s.fat_total,0)::double precision,
         (select count(*) from public.acessos a where a.loja_id = l.id)::bigint, l.criado_em
    from public.lojas l
    left join lateral (
      select count(*) qtd, sum(v.total) total, count(*) filter (where v.fat) fat_qtd, sum(v.total) filter (where v.fat) fat_total
        from public.vendas v
       where v.loja_id = l.id and v.dia between p_ini and p_fim
         and not v.cancelada and not v.apagada and not v.aberta and not v.receb
    ) s on true
   order by l.nome;
end $$;

-- A tela de login pergunta se já existe administrador (para mostrar o "primeiro acesso").
create or replace function public.tem_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.admins);
$$;

grant execute on function public.receber_vendas(text,jsonb), public.tem_admin() to anon, authenticated;
grant execute on function public.criar_loja(text), public.novo_codigo_loja(uuid), public.editar_loja(uuid,text,boolean),
  public.resumo_lojas(date,date), public.eh_admin(), public.minhas_lojas() to authenticated;
grant select on public.lojas, public.vendas, public.acessos, public.admins to authenticated;
