-- Cortesias Tôa Tôa (09/12/2026): eventos configuráveis. O Luau vira o evento "luau" com a configuração de hoje.
-- ct_logins: identidade com PIN (vários usuários de eventos diferentes podem usar o mesmo login = mesmo PIN).
--   hash = sha256(prefixo || pin). Logins do Luau mantêm o prefixo antigo "luau:<perfil>:" → nenhum PIN muda.
-- ct_eventos: configuração completa do evento; tipos e usuários em JSON (o editor salva o evento inteiro de uma vez).

create table if not exists ct_logins (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  prefixo text not null,
  pin_hash text,
  casa boolean not null default false,
  criado_em timestamptz not null default now()
);

create table if not exists ct_eventos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  nome text not null,
  status text not null default 'ativo' check (status in ('ativo', 'inativo')),
  frequencia text not null default 'semanal' check (frequencia in ('semanal', 'unica')),
  dia_semana int check (dia_semana between 0 and 6),
  data date,
  hora_inicio text not null default '22:00',
  fecha_dias int not null default 1 check (fecha_dias between 0 and 6),
  fecha_hora text not null default '03:30',
  open_bar boolean not null default false,
  open_bar_ate text,
  qr_prefixo text not null default 'TOA',
  tipos jsonb not null default '[]'::jsonb,
  usuarios jsonb not null default '[]'::jsonb,
  ordem int not null default 0,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

alter table ct_logins enable row level security;
alter table ct_eventos enable row level security;

alter table lu_luaus add column if not exists evento_id uuid references ct_eventos(id);
alter table lu_links add column if not exists evento_id uuid references ct_eventos(id);
alter table lu_links add column if not exists aba text;
alter table lu_cadastros add column if not exists evento_id uuid references ct_eventos(id);
alter table lu_log add column if not exists evento_id uuid references ct_eventos(id);

-- origem/tipo passam a ser validados pela configuração do evento; a data da edição é única por evento
do $$
declare r record;
begin
  for r in select conrelid::regclass::text t, conname from pg_constraint
           where conrelid::regclass::text in ('lu_links', 'lu_cadastros') and contype = 'c'
             and (pg_get_constraintdef(oid) ilike '%origem%' or pg_get_constraintdef(oid) ilike '%tipo%') loop
    execute format('alter table %I drop constraint %I', r.t, r.conname);
  end loop;
  for r in select conname from pg_constraint where conrelid = 'lu_luaus'::regclass and contype = 'u' loop
    execute format('alter table lu_luaus drop constraint %I', r.conname);
  end loop;
  for r in select indexname from pg_indexes where tablename = 'lu_luaus' and indexdef ilike '%unique%' and indexname not ilike '%pkey%' loop
    execute format('drop index if exists %I', r.indexname);
  end loop;
end $$;

create unique index if not exists lu_luaus_evento_data on lu_luaus (evento_id, data);
create index if not exists lu_links_evento on lu_links (evento_id, luau_id);
create index if not exists lu_cadastros_evento on lu_cadastros (evento_id, luau_id);
create index if not exists lu_log_evento on lu_log (evento_id, quando desc);

-- Evento 1: Luau Tôa Tôa (toda sexta, 22h, encerra sábado 3:30, open bar até 23:30)
do $$
declare
  l_palco uuid; l_hugo uuid; l_portaria uuid; l_admin uuid; ev uuid;
  taxa int := coalesce(nullif((select valor from config where chave = 'lu_taxa_normal'), '')::int, 50);
  ate text := coalesce((select valor from config where chave = 'lu_taxa_ate'), '23:30');
  cota_s int := coalesce(nullif((select valor from config where chave = 'lu_cota_palco'), '')::int, 25);
  cota_c int := coalesce(nullif((select valor from config where chave = 'lu_cota_colab'), '')::int, 15);
begin
  if exists (select 1 from ct_eventos where slug = 'luau') then return; end if;
  insert into ct_logins (nome, prefixo, pin_hash) values ('Palco', 'luau:palco:', (select valor from config where chave = 'lu_pin_palco')) returning id into l_palco;
  insert into ct_logins (nome, prefixo, pin_hash) values ('Coordenador Comercial', 'luau:hugo:', (select valor from config where chave = 'lu_pin_hugo')) returning id into l_hugo;
  insert into ct_logins (nome, prefixo, pin_hash) values ('Portaria', 'luau:portaria:', (select valor from config where chave = 'lu_pin_portaria')) returning id into l_portaria;
  insert into ct_logins (nome, prefixo, pin_hash, casa) values ('Diretoria', 'luau:admin:', (select valor from config where chave = 'lu_pin_admin'), true) returning id into l_admin;

  insert into ct_eventos (slug, nome, status, frequencia, dia_semana, hora_inicio, fecha_dias, fecha_hora, open_bar, open_bar_ate, qr_prefixo, ordem, tipos, usuarios)
  values ('luau', 'Luau Tôa Tôa', 'ativo', 'semanal', 5, '22:00', 1, '03:30', true, ate, 'LUAU-TOA', 1,
    jsonb_build_array(
      jsonb_build_object('codigo', 'premium', 'nome', 'Vip Premium', 'cor', 'amarelo', 'taxa', 0, 'so_open_bar', false, 'beneficio', ''),
      jsonb_build_object('codigo', 'camarote', 'nome', 'Vip Camarote', 'cor', 'marinho', 'taxa', 0, 'so_open_bar', false, 'beneficio', 'acesso ao camarote'),
      jsonb_build_object('codigo', 'normal', 'nome', 'Taxa de serviço', 'cor', 'laranja', 'taxa', taxa, 'so_open_bar', true, 'beneficio', '')
    ),
    jsonb_build_array(
      jsonb_build_object('codigo', 'palco', 'nome', 'Palco', 'login_id', l_palco, 'lista', 'nao', 'portaria', false, 'admin', false, 'abas', jsonb_build_array(
        jsonb_build_object('id', 'sorteio', 'rotulo', 'Sorteio', 'tipo', 'premium', 'cota', cota_s, 'pede_obs', false, 'alerta', true, 'mensagem', 'Você foi sorteado(a) no palco e ganhou uma cortesia *Vip Premium*'),
        jsonb_build_object('id', 'colab', 'rotulo', 'Colaboradores', 'tipo', 'normal', 'cota', cota_c, 'pede_obs', false, 'alerta', false, 'mensagem', 'Você ganhou uma cortesia de colaborador do palco'))),
      jsonb_build_object('codigo', 'hugo', 'nome', 'Coordenador Comercial', 'login_id', l_hugo, 'lista', 'resumida', 'portaria', true, 'admin', false, 'abas', jsonb_build_array(
        jsonb_build_object('id', 'premium', 'rotulo', 'Vip Premium', 'tipo', 'premium', 'cota', null, 'pede_obs', true, 'alerta', true, 'mensagem', ''),
        jsonb_build_object('id', 'camarote', 'rotulo', 'Vip Camarote', 'tipo', 'camarote', 'cota', null, 'pede_obs', true, 'alerta', true, 'mensagem', ''),
        jsonb_build_object('id', 'normal', 'rotulo', 'Taxa de serviço', 'tipo', 'normal', 'cota', null, 'pede_obs', true, 'alerta', true, 'mensagem', ''))),
      jsonb_build_object('codigo', 'portaria', 'nome', 'Portaria', 'login_id', l_portaria, 'lista', 'nao', 'portaria', true, 'admin', false, 'abas', '[]'::jsonb),
      jsonb_build_object('codigo', 'admin', 'nome', 'Administrativo', 'login_id', l_admin, 'lista', 'completa', 'portaria', true, 'admin', true, 'abas', '[]'::jsonb)
    ))
  returning id into ev;

  update lu_luaus set evento_id = ev where evento_id is null;
  update lu_links set evento_id = ev where evento_id is null;
  update lu_cadastros set evento_id = ev where evento_id is null;
  update lu_log set evento_id = ev where evento_id is null;
end $$;
