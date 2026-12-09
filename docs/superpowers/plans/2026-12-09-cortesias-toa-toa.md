# Cortesias Tôa Tôa (eventos) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transformar o Cortesias do Luau no Cortesias Tôa Tôa: vários eventos configuráveis por tela, com o Luau como evento 1.

**Architecture:** A função Edge `luau` evolui no lugar (mesmo endereço) e passa a ler toda regra da configuração do evento
(tabelas `ct_*`); as tabelas `lu_*` ganham `evento_id`. O site estático ganha entrada única, tela "Distribuir" genérica e
editor de eventos; `palco.html`/`hugo.html` viram atalhos.

**Tech Stack:** Supabase Postgres + Edge Function Deno (supabase-js), HTML/JS puro no GitHub Pages, PowerShell para testes.

**Spec:** `docs/superpowers/specs/2026-12-09-cortesias-toa-toa-design.md`

## Global Constraints

- Português em tudo que o usuário vê; sem dependências novas; estilo de `comum.css`/`comum.js`.
- Horário da Bahia (UTC-3, sem horário de verão).
- Luau: sexta; **encerra sábado 03:30** (links vencem, lista vira); open bar até 23:30; Taxa de serviço R$ 50 só até o fim do
  open bar; Palco: Sorteio (Vip Premium, cota 25) + Colaboradores (Taxa, cota 15), sem observação; Coordenador (`hugo`):
  Vip Premium, Vip Camarote, Taxa, sem cota, com observação, opera portaria, lista resumida; Portaria; Administrativo = casa.
- Códigos do Luau preservados: usuários `palco`,`hugo`,`portaria`,`admin`; tipos `premium`,`normal`,`camarote`;
  hash do PIN `sha256("luau:<perfil>:<pin>")`; QR `LUAU-TOA:<16>`; eventos novos `TOA:<16>`.
- Base zerada em 09/12/2026 (sem dados a migrar além de PINs e configurações).
- Horário interno da taxa nunca aparece para o convidado.
- Criar/trocar PIN exige `config.admin_pin` (setor de compras).

## Review Focus

1. Evento semanal entre o fim de uma edição (sáb 03:30) e o dia seguinte → a edição "da vez" é a próxima sexta; links da
   anterior dizem "era de outra semana".
2. Fim do open bar depois da meia-noite (ex.: 01:00) → conta como madrugada seguinte, não como início da noite.
3. Evento de data única já encerrado → vira Inativo sozinho; cadastro e geração bloqueados com mensagem clara.
4. Login ligado a dois eventos → o mesmo PIN entra nos dois; PIN repetido na criação de usuário é recusado.
5. Mudança de taxa/cota com links já gerados → cadastros guardam `taxa_valor`; cota conta só links da edição atual.

---

### Task 1: Banco (tabelas de eventos + Luau como evento 1)

**Files:** Create `supabase/migracao_eventos.sql`

**Interfaces — Produces:**
- `ct_logins(id uuid pk, nome text, prefixo text, pin_hash text, casa bool default false)`; hash = sha256(prefixo||pin).
- `ct_eventos(id uuid pk, slug text unique, nome text, status text check in ('ativo','inativo'), frequencia text check in
  ('semanal','unica'), dia_semana int null, data date null, hora_inicio time, fecha_dias int, fecha_hora time,
  open_bar bool, open_bar_ate time null, qr_prefixo text, criado_em timestamptz)`.
- `ct_tipos(id, evento_id fk, codigo text, nome text, cor text check in ('amarelo','marinho','laranja','verde'), taxa int,
  taxa_so_open_bar bool, ordem int, unique(evento_id,codigo))`.
- `ct_usuarios(id, evento_id fk, codigo text, nome text, login_id fk null, perms jsonb, ordem int, unique(evento_id,codigo))`;
  `perms = {abas:[{id,rotulo,tipo,cota|null,pede_obs,mensagem,alerta?}], lista:'nao'|'resumida'|'completa', portaria, admin}`.
- `lu_luaus/lu_links/lu_cadastros/lu_log` + `evento_id uuid` (lu_luaus unique(evento_id,data)); `lu_links.aba text`;
  checks de `origem`/`tipo` removidos.
- Dados: evento `luau` com os valores dos Global Constraints; 4 usuários; 4 logins com o hash atual de `config.lu_pin_*`
  (login do `admin` com `casa=true`).

- [ ] Step 1: Escrever o SQL e aplicar com `apply_migration` (se bloquear, pedir ao usuário para rodar no SQL Editor).
- [ ] Step 2: Verificar com `execute_sql`: 1 evento `luau`, 3 tipos, 4 usuários com `login_id`, 4 logins com hash igual a `config.lu_pin_<perfil>`.
- [ ] Step 3: Commit.

### Task 2: Motor do evento na função (edição, horários, PIN)

**Files:** Modify `supabase/functions/luau/index.ts` (reescrita do núcleo); Create `testes/smoke.ps1`

**Interfaces — Produces (dentro da função):**
- `carregarEvento(slug): Evento` (evento + tipos + usuários, 1 ida ao banco por tabela, cache por requisição).
- `edicaoAtual(ev, agora): string /*AAAA-MM-DD*/`, `fechamento(ev, data): ISO`, `inicio(ev, data): ISO`,
  `fimTaxa(ev, data): ISO|null`, `cobraTaxa(ev, tipo, data): bool`, `acontecendo(ev, agora): bool`.
- `tick(ev)`: fecha edições vencidas do evento; evento `unica` encerrado → `status='inativo'`.
- Autenticação: headers `x-evento` (slug, padrão `luau`), `x-usuario` (código; aceita `x-perfil` antigo), `x-pin`;
  `x-usuario: casa` = login `casa=true`, com poderes de admin em qualquer evento.
- `GET /api/eventos` (público): `[{slug,nome,status,acontecendo,edicao,usuarios:[{codigo,nome}]}]` só ativos.

- [ ] Step 1: `testes/smoke.ps1` com as checagens: `/api/eventos` traz `luau` com 4 usuários; `/api/estado` com `x-evento: luau` traz `edicao` = próxima sexta (antes de sáb 03:30 = sexta passada); rota autenticada com PIN errado → 401.
- [ ] Step 2: Implementar e publicar (`deploy_edge_function`, `verify_jwt=false`).
- [ ] Step 3: Rodar `testes/smoke.ps1` → tudo OK. Commit.

### Task 3: Rotas por evento (distribuir, cadastro, ingresso, portaria, painel)

**Files:** Modify `supabase/functions/luau/index.ts`; Modify `testes/smoke.ps1`

**Interfaces — Produces:**
- `GET /api/distribuir` → `{evento, edicao_fmt, vence_em, abas:[{id,rotulo,tipo,tipo_nome,cor,taxa,cota,usados,restantes,links}], lista:'nao'|'resumida'|'completa', portaria}`.
- `POST /api/distribuir/enviar {aba, telefone?, nota?, qr?}` → `{ok, link}`; link traz `tipo_nome, cor, taxa, mensagem` (texto pronto do WhatsApp).
- `GET /api/lista` (resumida ou completa conforme perms).
- Mantidas com o mesmo formato: `/api/link/:t`, `/api/link/:t/consultar`, `/api/link/:t/cadastro`, `/api/ingresso` (agora devolve `ingressos: [...]` de todos os eventos ativos), `/api/portaria/lista|liberar|qr|desfazer`, `/api/painel`, `/api/luaus/:id`, `/api/admin/*`.
- Link responde `pede_observacao` pela aba; ingresso/link trazem `tipo_nome`, `cor`, `taxa`, `qr_prefixo`.

- [ ] Step 1: Ampliar smoke: `/api/link/XXXXXXXX` → 404 "não é válido"; `/api/ingresso` errado → 404 genérico; `/api/portaria/qr` sem PIN → 401.
- [ ] Step 2: Implementar, publicar, rodar smoke. Commit.

### Task 4: Rotas de administração de eventos

**Files:** Modify `supabase/functions/luau/index.ts`

**Interfaces — Produces (só `casa`):**
- `GET /api/casa/eventos` → todos (inclui inativos) com tipos e usuários (sem hash).
- `POST /api/casa/eventos {evento, tipos, usuarios}` cria; `POST /api/casa/eventos/:slug` atualiza (mesmo corpo).
- Usuário no corpo: `{codigo, nome, perms, pin_novo?, ligar_a?: {evento, usuario}, admin_pin?}`; `pin_novo` exige `admin_pin`
  e é recusado se já for de outro login; `ligar_a` reaproveita o `login_id`.
- Validação: slug `^[a-z0-9-]{2,30}$`; tipo usado por aba existe; horário `HH:MM`.

- [ ] Step 1: Implementar, publicar; verificar `GET /api/casa/eventos` sem PIN → 401. Commit.

### Task 5: Site — entrada única e contexto do evento

**Files:** Modify `comum.js`, `comum.css`, `index.html`

**Interfaces — Produces (comum.js):**
- `EVENTO` (slug atual; de `?e=` ou `localStorage.ct_evento`, padrão `luau`); `api()` envia `x-evento`, `x-usuario`, `x-pin`.
- `telaPin(usuarios: string[], aoEntrar, opcoes)`; PIN salvo em `ct_pin_<slug>_<usuario>` (lê também `lu_pin_<perfil>` do Luau).
- `seloTipo(cor, nome)`; `gratis` passa a ser `taxa === 0`. Remove `TIPO_NOME` fixo e `mensagemWhats` (texto vem do servidor).
- `index.html`: título "Cortesias Tôa Tôa"; cartões dos eventos (status/acontecendo) → usuários → PIN → abre a tela certa
  (admin → `painel.html`, abas → `distribuir.html`, só portaria → `portaria.html`).

- [ ] Step 1: Implementar; abrir no navegador (Chrome) a página publicada e conferir os cartões. Commit.

### Task 6: Site — Distribuir, Portaria, Cadastro, Ingresso

**Files:** Create `distribuir.html`; Modify `palco.html`, `hugo.html` (viram redirecionamento para `distribuir.html?e=luau&u=palco|hugo`), `portaria.html`, `cadastro.html`, `ingresso.html`

- `distribuir.html`: abas do usuário (cota, copiar, WhatsApp, QR, lista de links), aba "Lista" se tiver, botão "Abrir a portaria" se tiver.
- `portaria.html`: usa `x-evento`; aceita QR `LUAU-TOA:` e `TOA:`; textos de tipo vindos do servidor.
- `cadastro.html`/`ingresso.html`: nome do evento no topo, tipo/cor/taxa do servidor; recuperação lista vários ingressos.

- [ ] Step 1: Implementar; conferir no navegador `palco.html` redirecionando e `cadastro.html?c=XXXX` mostrando "não é válido". Commit.

### Task 7: Site — Painel e editor de eventos

**Files:** Modify `painel.html`; Create `eventos.html`

- `painel.html`: por evento (`x-evento`); "Ajustes" vira atalho para editar o evento; casa vê aba "Eventos".
- `eventos.html`: lista (Ativo/Acontecendo/Inativo) + "Criar evento"; editor com abas **Geral, Horários, Tipos de cortesia,
  Usuários, Mensagens**; usuário: PIN novo (pede PIN do setor de compras) ou "ligar ao login de…".

- [ ] Step 1: Implementar; criar pelo navegador um evento de teste "teste-unico" (sem PIN) e conferir que aparece na entrada; apagar depois. Commit.

### Task 8: Publicar, testar ponta a ponta, fluidez

- [ ] Step 1: Smoke completo verde; push na `main`; aguardar Pages.
- [ ] Step 2: Pedir ao usuário o teste com os PINs reais (Palco, Coordenador, Portaria, Admin) — nunca digitar PINs por ele.
- [ ] Step 3: Revisão de fluidez: número de chamadas por tela, tamanho das respostas do painel, recarregamentos, cliques até gerar
  link/liberar; aplicar as melhorias de baixo risco; relatar.
