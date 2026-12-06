-- Cortesias do Luau — ingresso com QR Code (06/12/2026)
-- Cada cadastro ganha um código de entrada (16 caracteres aleatórios, ~80 bits) que vai dentro do QR do ingresso.
-- A portaria lê o QR pela tela do sistema; o código sozinho não dá acesso a nada fora dela.

alter table public.lu_cadastros add column if not exists entrada_token text;
create unique index if not exists lu_cadastros_entrada_token_key on public.lu_cadastros (entrada_token);

-- Código aleatório com o mesmo alfabeto da função (sem 0/O, 1/I)
create or replace function private_lu_novo_codigo() returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(b, i) % 32) + 1, 1), '')
  from (select extensions.gen_random_bytes(16) as b) x, generate_series(0, 15) as i
$$;

-- Quem já está na lista deste Luau também ganha o seu ingresso
update public.lu_cadastros set entrada_token = private_lu_novo_codigo()
where entrada_token is null and status in ('aguardando', 'presente');

drop function private_lu_novo_codigo();
