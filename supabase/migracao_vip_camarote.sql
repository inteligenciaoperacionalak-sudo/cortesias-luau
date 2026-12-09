-- Cortesias do Luau — Vip Camarote (09/12/2026)
-- Terceiro tipo de cortesia: gratuito, libera direto na portaria. Só o Coordenador Comercial e o administrativo geram.
alter table public.lu_links drop constraint if exists lu_links_tipo_check;
alter table public.lu_links add constraint lu_links_tipo_check check (tipo in ('premium', 'normal', 'camarote'));
alter table public.lu_cadastros drop constraint if exists lu_cadastros_tipo_check;
alter table public.lu_cadastros add constraint lu_cadastros_tipo_check check (tipo in ('premium', 'normal', 'camarote'));
