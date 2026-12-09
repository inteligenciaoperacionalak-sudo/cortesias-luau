// Cortesias do Luau — API (Tôa Tôa)
// Quatro perfis com PIN próprio (criados/trocados com o PIN do setor de compras, config.admin_pin, como nos outros sistemas):
//   palco    — duas abas, cada uma com cota semanal própria (recarregam sábado 3h30):
//              Sorteio       — links Vip Premium grátis (config.lu_cota_palco, padrão 25)
//              Colaboradores — links com taxa de serviço, para os funcionários do palco (config.lu_cota_colab, padrão 15)
//   hugo     — Coordenador Comercial: envia links Vip Premium (R$ 0) e Taxa de serviço, sem cota;
//              vê a lista do Luau da vez só para consulta (sem documento, nascimento ou telefone)
//   portaria — vê só a lista do Luau da semana, confere o documento e libera (clique obrigatório)
//   admin    — painel: base geral, histórico por pessoa, links próprios (origem "admin"), alertas, cadastro manual, exportação; entra em todas as telas
// Regras da semana (horário da Bahia, UTC-3):
//   - toda cortesia vale só para o PRÓXIMO Luau (sexta); uma lista por semana
//   - link do Hugo vence sábado 3h30; link do palco vence sábado 3h30
//   - sábado 3h30 o Luau fecha: quem não teve presença vira "não compareceu", todo mundo da lista vira INATIVO,
//     a cota do palco recarrega e abre a lista do próximo Luau (feito "por demanda", na primeira chamada depois da hora)
//   - pessoa INATIVA só volta a ativar entrando por um novo link (o documento puxa os dados)
//   - 05/11/2026: o número de destino do link é opcional (sem número, o link é só copiado); com número, o cadastro com outro telefone fica marcado "divergente"
//   - 26/11/2026: taxa de serviço do Vip normal R$ 50 (config.lu_taxa_normal muda sem novo deploy). Cada cadastro guarda
//     o valor vigente (lu_cadastros.taxa_valor), então mudar a taxa não altera Luaus passados.
//     Links podem ser gerados para QR Code (lu_links.via_qr): mesmo link de uso único, mostrado na tela para a pessoa ler.
//   - 06/12/2026: "Vip normal" passa a se chamar "Taxa de serviço" (o código interno continua "normal").
//     Palco: sorteio 25 + colaboradores 15 por semana. Colaborador = link do palco com tipo "normal"; não conta no alerta de palco repetido.
//   - 06/12/2026: ingresso com QR Code. Cada cadastro ganha lu_cadastros.entrada_token (16 caracteres); o QR leva "LUAU-TOA:<código>".
//     A pessoa salva o ingresso (imagem/PDF), reabre pelo link ou recupera com documento + nascimento (/api/ingresso).
//     Portaria lê o QR (/api/portaria/qr): Vip Premium libera na hora; Taxa de serviço só depois do "Pagamento realizado, liberar".
//     O documento continua sendo conferido fisicamente.
//   - 09/12/2026: o PIN do Coordenador Comercial também abre a portaria (botão "Abrir a portaria" na tela dele).
//   - 09/12/2026: terceiro tipo "camarote" (Vip Camarote): grátis, libera direto no QR. Só Coordenador Comercial e administrativo geram (o palco não).
//   - 09/12/2026: o Luau encerra sábado 3:30 (antes era 8h): links vencem, a portaria fecha a lista e abre a semana seguinte.
//   - 09/12/2026: a Taxa de serviço é o open bar (22h às 23:30). Depois do horário config.lu_taxa_ate (padrão 23:30) da noite do Luau,
//     a Taxa de serviço libera direto, sem cobrança (taxa_recebida = false, log com sem_taxa).

import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-pin, x-perfil",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const PERFIS: Record<string, string> = { palco: "Palco", hugo: "Coordenador Comercial", portaria: "Portaria", admin: "Administrativo" };
const TIPOS: Record<string, string> = { premium: "Vip Premium", normal: "Taxa de serviço", camarote: "Vip Camarote" };
const TAXA_PADRAO = 50;
const TAXA_ATE_PADRAO = "23:30"; // fim do open bar: depois disso a Taxa de serviço não é cobrada
const COTA_PADRAO = 25;
const COTA_COLAB_PADRAO = 15;
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const FUSO_MS = 3 * 3600 * 1000; // Bahia = UTC-3, sem horário de verão
const FECHA_MIN = 3 * 60 + 30; // sábado 3:30 (Bahia): o Luau encerra e abre a lista da semana seguinte

// Taxa vigente, lida uma vez por chamada (config.lu_taxa_normal; padrão R$ 50)
let TAXA = TAXA_PADRAO;
let TAXA_ATE = TAXA_ATE_PADRAO;

type Luau = { id: string; data: string; status: string; aberto_em: string; fechado_em: string | null; fechado_por: string | null };
type Pessoa = { id: string; cpf: string | null; rg: string | null; nome: string; nome_busca: string; telefone: string; nascimento: string; status: string; criado_em: string; atualizado_em: string };
type Link = { id: string; token: string; luau_id: string; origem: string; tipo: string; telefone_destino: string | null; nota: string | null; gerado_por: string; criado_em: string; expira_em: string; usado_em: string | null; cadastro_id: string | null; via_qr: boolean };
type Cadastro = { id: string; luau_id: string; pessoa_id: string; link_id: string | null; origem: string; tipo: string; observacao: string | null; telefone_informado: string; telefone_divergente: boolean; status: string; liberado_em: string | null; liberado_por: string | null; taxa_recebida: boolean; desfeito_em: string | null; desfeito_por: string | null; criado_em: string; taxa_valor: number | null };

// ------------------------------------------------------------------ util ---
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...CORS } });
}
async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function getConfig(chave: string): Promise<string | null> {
  const { data } = await db.from("config").select("valor").eq("chave", chave).maybeSingle();
  return data ? data.valor : null;
}
async function taxaNormal(): Promise<number> {
  const v = Number(await getConfig("lu_taxa_normal"));
  return Number.isInteger(v) && v > 0 ? v : TAXA_PADRAO;
}
async function taxaAte(): Promise<string> {
  const v = String(await getConfig("lu_taxa_ate") || "");
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : TAXA_ATE_PADRAO;
}
// Instante em que a cobrança da taxa acaba na noite do Luau (horário da Bahia). Horários antes das 8h contam como madrugada de sábado.
function fimTaxa(luau: string): string {
  const [h, m] = TAXA_ATE.split(":").map(Number);
  const d = new Date(luau + "T00:00:00Z").getTime() + (h < 8 ? 24 : 0) * 3600e3 + h * 3600e3 + m * 60e3 + FUSO_MS;
  return new Date(d).toISOString();
}
const cobraTaxa = (luau: string) => Date.now() < Date.parse(fimTaxa(luau));
const hashPerfil = (perfil: string, pin: string) => sha256("luau:" + perfil + ":" + pin);
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uuidOk = (v: unknown) => /^[0-9a-f-]{36}$/.test(String(v || ""));
const dataOk = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !isNaN(Date.parse(String(v)));
const limpa = (v: unknown, max = 80) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const normBusca = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const isoDia = (d: Date) => d.toISOString().slice(0, 10);
// Valor da taxa de um cadastro: o que valia quando a pessoa se cadastrou (cadastros antigos, sem valor salvo, usam a taxa atual)
const taxaDe = (c: { tipo: string; taxa_valor?: number | null }) => c.tipo === "normal" ? (c.taxa_valor ?? TAXA) : 0;

const ERRO_TEL = "Telefone inválido. Digite DDD + número completo, ex.: 73 99999-9999 (sem o 55).";
function normTel(v: unknown): string | null {
  let d = String(v ?? "").replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (!/^[1-9][1-9]/.test(d)) return null;
  if (d.length === 11 && d[2] === "9") return d;
  if (d.length === 10 && /[2-5]/.test(d[2])) return d;
  return null;
}
// CPF com dígitos verificadores; RG = 5 a 14 caracteres (números e letras)
function cpfValido(c: string): boolean {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function normDoc(v: unknown): { cpf?: string; rg?: string } | null {
  const bruto = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!bruto) return null;
  if (/^\d{11}$/.test(bruto)) return cpfValido(bruto) ? { cpf: bruto } : null;
  if (/^[A-Z0-9]{5,14}$/.test(bruto) && /\d/.test(bruto)) return { rg: bruto };
  return null;
}
function gerarToken(tamanho = 8): string {
  const arr = new Uint8Array(tamanho);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => ALFABETO[b % ALFABETO.length]).join("");
}
function fmtData(iso: string): string { return iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4); }

// ------------------------------------------------------- semana do Luau ---
// Luau "da vez": a sexta cuja semana ainda não fechou. A semana vai de sábado 3h30 até o sábado seguinte 3h30.
function luauAtual(): string {
  const t = new Date(Date.now() - FUSO_MS); // relógio da Bahia lido como UTC
  const dow = t.getUTCDay();
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  if (dow === 6 && t.getUTCHours() * 60 + t.getUTCMinutes() < FECHA_MIN) { d.setUTCDate(d.getUTCDate() - 1); return isoDia(d); }
  d.setUTCDate(d.getUTCDate() + ((5 - dow + 7) % 7));
  return isoDia(d);
}
// Sábado depois do Luau, na hora dada (Bahia) → instante em UTC
function sabadoAs(luau: string, hora: number, minuto = 0): string {
  const d = new Date(luau + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(hora, minuto);
  return new Date(d.getTime() + FUSO_MS).toISOString();
}
// 09/12/2026: o Luau encerra sábado 3:30 — todos os links vencem nessa hora e a semana seguinte abre
const expiraHugo = (luau: string) => sabadoAs(luau, 3, 30);
const expiraPalco = (luau: string) => sabadoAs(luau, 3, 30);

async function garantirLuau(data: string): Promise<Luau> {
  const { data: l } = await db.from("lu_luaus").select("*").eq("data", data).maybeSingle();
  if (l) return l as Luau;
  const { data: novo } = await db.from("lu_luaus").insert({ data }).select("*").single();
  if (novo) return novo as Luau;
  const { data: de } = await db.from("lu_luaus").select("*").eq("data", data).single();
  return de as Luau;
}

// Fecha um Luau: aguardando → não compareceu; todos da lista → INATIVO; links não usados → expirados (ficam com expira_em no passado)
async function fecharLuau(l: Luau, por: string) {
  const { data: cads } = await db.from("lu_cadastros").select("id,pessoa_id,status").eq("luau_id", l.id);
  const lista = (cads || []) as { id: string; pessoa_id: string; status: string }[];
  const faltaram = lista.filter((c) => c.status === "aguardando").map((c) => c.id);
  if (faltaram.length) await db.from("lu_cadastros").update({ status: "nao_compareceu" }).in("id", faltaram);
  const pessoas = Array.from(new Set(lista.filter((c) => c.status !== "removido").map((c) => c.pessoa_id)));
  if (pessoas.length) await db.from("lu_pessoas").update({ status: "inativo", atualizado_em: new Date().toISOString() }).in("id", pessoas);
  await db.from("lu_luaus").update({ status: "fechado", fechado_em: new Date().toISOString(), fechado_por: por }).eq("id", l.id);
  await db.from("lu_log").insert({ perfil: por, acao: "fechar_luau", detalhes: { luau: l.data, presentes: lista.filter((c) => c.status === "presente").length, nao_compareceu: faltaram.length } });
}

// Manutenção "por demanda": roda no começo de toda chamada. Fecha Luaus passados e garante o da vez.
async function tick(): Promise<Luau> {
  const atual = luauAtual();
  const { data: abertos } = await db.from("lu_luaus").select("*").eq("status", "aberto").lt("data", atual);
  for (const l of (abertos || []) as Luau[]) await fecharLuau(l, "sistema");
  return garantirLuau(atual);
}

function statusLink(l: Link): string {
  if (l.usado_em) return "usado";
  if (Date.parse(l.expira_em) < Date.now()) return "expirado";
  return "enviado";
}
async function cotaPalco(): Promise<number> {
  const v = Number(await getConfig("lu_cota_palco"));
  return Number.isInteger(v) && v > 0 ? v : COTA_PADRAO;
}
// Cota dos colaboradores do palco (links com taxa de serviço)
async function cotaColab(): Promise<number> {
  const bruto = await getConfig("lu_cota_colab");
  const v = Number(bruto);
  return bruto !== null && Number.isInteger(v) && v >= 0 ? v : COTA_COLAB_PADRAO;
}
// Aba do palco: "sorteio" (Vip Premium) ou "colab" (Taxa de serviço). Cada aba tem a sua cota.
const ABA_TIPO: Record<string, string> = { sorteio: "premium", colab: "normal" };

async function autenticar(req: Request): Promise<string | null> {
  const perfil = req.headers.get("x-perfil") || "";
  const pin = req.headers.get("x-pin") || "";
  if (!PERFIS[perfil] || !pin) return null;
  const hash = await getConfig("lu_pin_" + perfil);
  if (!hash) return null;
  if ((await hashPerfil(perfil, pin)) !== hash) { await espera(400); return null; }
  return perfil;
}

function docDe(p: Pessoa) { return p.cpf ? { tipo: "CPF", numero: p.cpf } : { tipo: "RG", numero: p.rg! }; }
function publico(p: Pessoa) {
  return { id: p.id, nome: p.nome, telefone: p.telefone, nascimento: p.nascimento, cpf: p.cpf, rg: p.rg, documento: docDe(p), status: p.status };
}

// Gera um link e devolve o que a tela precisa para montar a mensagem do WhatsApp (ou o QR Code)
async function gerarLink(luau: Luau, origem: string, tipo: string, telefone: string | null, perfil: string, nota: string | null, via_qr = false) {
  const expira_em = origem === "palco" ? expiraPalco(luau.data) : expiraHugo(luau.data);
  for (let i = 0; i < 5; i++) {
    const { data, error } = await db.from("lu_links").insert({ token: gerarToken(), luau_id: luau.id, origem, tipo, telefone_destino: telefone, nota, gerado_por: perfil, expira_em, via_qr }).select("*").single();
    if (!error && data) return data as Link;
    if (error && error.code !== "23505") break;
  }
  return null;
}
function linkSaida(l: Link, luau: Luau) {
  return { id: l.id, token: l.token, origem: l.origem, tipo: l.tipo, tipo_nome: TIPOS[l.tipo], taxa: l.tipo === "normal" ? TAXA : 0, taxa_ate: TAXA_ATE, telefone: l.telefone_destino, nota: l.nota, via_qr: !!l.via_qr, gerado_por: l.gerado_por, criado_em: l.criado_em, expira_em: l.expira_em, usado_em: l.usado_em, status: statusLink(l), luau: luau.data };
}
async function linksDoLuau(luau: Luau, origem?: string) {
  let q = db.from("lu_links").select("*").eq("luau_id", luau.id).order("criado_em", { ascending: false });
  if (origem) q = q.eq("origem", origem);
  const { data } = await q;
  return ((data || []) as Link[]).map((l) => linkSaida(l, luau));
}
// Telefone e QR são excludentes: link de QR não tem número de destino
function lerTelefone(body: Record<string, unknown>): { telefone: string | null; erro?: string } {
  if (body.qr) return { telefone: null };
  const tem = String(body.telefone || "").replace(/\D/g, "");
  if (!tem) return { telefone: null };
  const t = normTel(body.telefone);
  return t ? { telefone: t } : { telefone: null, erro: ERRO_TEL };
}

// Lista de um Luau com os dados da pessoa (portaria, painel, exportação)
async function listaDoLuau(luau: Luau, comRemovidos = false) {
  const { data: cads } = await db.from("lu_cadastros").select("*").eq("luau_id", luau.id).order("criado_em");
  const lista = ((cads || []) as Cadastro[]).filter((c) => comRemovidos || c.status !== "removido");
  const ids = Array.from(new Set(lista.map((c) => c.pessoa_id)));
  const { data: pes } = ids.length ? await db.from("lu_pessoas").select("*").in("id", ids) : { data: [] };
  const porId = new Map<string, Pessoa>();
  for (const p of (pes || []) as Pessoa[]) porId.set(p.id, p);
  return lista.map((c) => {
    const p = porId.get(c.pessoa_id);
    return {
      id: c.id, luau: luau.data, pessoa_id: c.pessoa_id,
      nome: p ? p.nome : "(excluído)", nome_busca: p ? p.nome_busca : "", telefone: p ? p.telefone : c.telefone_informado, nascimento: p ? p.nascimento : null,
      documento: p ? docDe(p) : null,
      origem: c.origem, tipo: c.tipo, tipo_nome: TIPOS[c.tipo], taxa: taxaDe(c),
      observacao: c.observacao, telefone_divergente: c.telefone_divergente, telefone_informado: c.telefone_informado,
      status: c.status, liberado_em: c.liberado_em, liberado_por: c.liberado_por, taxa_recebida: c.taxa_recebida,
      desfeito_em: c.desfeito_em, desfeito_por: c.desfeito_por, criado_em: c.criado_em,
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
function resumoLista(lista: Awaited<ReturnType<typeof listaDoLuau>>) {
  const ativos = lista.filter((c) => c.status !== "removido");
  const presentes = ativos.filter((c) => c.status === "presente");
  const soma = (xs: { taxa: number }[]) => xs.reduce((s, c) => s + c.taxa, 0);
  return {
    total: ativos.length,
    aguardando: ativos.filter((c) => c.status === "aguardando").length,
    presentes: presentes.length,
    nao_compareceu: ativos.filter((c) => c.status === "nao_compareceu").length,
    premium: ativos.filter((c) => c.tipo === "premium").length,
    normal: ativos.filter((c) => c.tipo === "normal").length,
    camarote: ativos.filter((c) => c.tipo === "camarote").length,
    presentes_premium: presentes.filter((c) => c.tipo === "premium").length,
    presentes_normal: presentes.filter((c) => c.tipo === "normal").length,
    presentes_camarote: presentes.filter((c) => c.tipo === "camarote").length,
    taxa_esperada: soma(presentes.filter((c) => c.tipo === "normal")),
    taxa_recebida: soma(presentes.filter((c) => c.tipo === "normal" && c.taxa_recebida)),
    por_origem: { palco: ativos.filter((c) => c.origem === "palco").length, hugo: ativos.filter((c) => c.origem === "hugo").length, admin: ativos.filter((c) => c.origem === "admin").length },
    divergentes: ativos.filter((c) => c.telefone_divergente).length,
  };
}

async function log(perfil: string, acao: string, detalhes: Record<string, unknown>) {
  await db.from("lu_log").insert({ perfil, acao, detalhes });
}

// ------------------------------------------------------------- ingresso ---
// Cada cadastro tem um código de entrada (16 caracteres) que vai no QR do ingresso como "LUAU-TOA:<código>".
// Só a tela da portaria (com PIN) transforma o código em liberação.
const novoCodigoEntrada = () => gerarToken(16);
function ingressoDe(c: { tipo: string; taxa_valor?: number | null; entrada_token: string | null; status: string }, p: Pessoa, luau: Luau) {
  return { codigo: c.entrada_token, nome: p.nome, tipo: c.tipo, tipo_nome: TIPOS[c.tipo], taxa: taxaDe(c), taxa_ate: TAXA_ATE, luau: luau.data, luau_fmt: fmtData(luau.data), documento: docDe(p), status: c.status };
}
// Ingresso de um cadastro, só se for do Luau da vez e ainda valer (aguardando ou já entrou)
async function ingressoDoCadastro(cadastroId: string, luau: Luau) {
  const { data: c } = await db.from("lu_cadastros").select("*").eq("id", cadastroId).maybeSingle();
  if (!c) return null;
  const cc = c as Cadastro & { entrada_token: string | null };
  if (cc.luau_id !== luau.id || !["aguardando", "presente"].includes(cc.status)) return null;
  if (!cc.entrada_token) {
    const codigo = novoCodigoEntrada();
    await db.from("lu_cadastros").update({ entrada_token: codigo }).eq("id", cc.id).is("entrada_token", null);
    cc.entrada_token = codigo;
  }
  const { data: p } = await db.from("lu_pessoas").select("*").eq("id", cc.pessoa_id).maybeSingle();
  return p ? ingressoDe(cc, p as Pessoa, luau) : null;
}
const horaBahia = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Bahia", hour: "2-digit", minute: "2-digit" });

// ------------------------------------------------------------------- rotas ---
Deno.serve(async (req: Request) => {
  try {
    const url = new URL(req.url);
    let p = url.pathname.replace(/^\/functions\/v1/, "").replace(/^\/luau/, "");
    if (p === "") p = "/";
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (!p.startsWith("/api/")) return json({ erro: "Rota não encontrada." }, 404);
    const [luau, taxa, ate] = await Promise.all([tick(), taxaNormal(), taxaAte()]);
    TAXA = taxa;
    TAXA_ATE = ate;
    const agora = new Date().toISOString();
    // Depois de um fechamento manual, nada entra nem sai da lista até a próxima semana abrir (sábado 3h30)
    const FECHADO = luau.status !== "aberto" ? json({ erro: "O Luau de " + fmtData(luau.data) + " já foi fechado. A lista da próxima semana abre sábado às 3h30." }, 400) : null;

    // ================================================================ públicas ===
    if (p === "/api/estado" && req.method === "GET") {
      const [empresa, ...pins] = await Promise.all([getConfig("empresa"), ...Object.keys(PERFIS).map((k) => getConfig("lu_pin_" + k))]);
      const perfis: Record<string, unknown> = {};
      Object.keys(PERFIS).forEach((k, i) => perfis[k] = { nome: PERFIS[k], temPin: !!pins[i] });
      return json({ empresa: empresa || "", luau: luau.data, taxa: TAXA, taxa_ate: TAXA_ATE, perfis });
    }

    // Criar ou trocar o PIN de um perfil. Exige o PIN do setor de compras.
    if (p === "/api/pin" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const perfil = String(body.perfil || "");
      if (!PERFIS[perfil]) return json({ erro: "Perfil inválido." }, 400);
      const adminHash = await getConfig("admin_pin");
      if (!adminHash) return json({ erro: "O PIN do setor de compras ainda não foi criado." }, 400);
      if ((await sha256(String(body.admin_pin || ""))) !== adminHash) { await espera(400); return json({ erro: "PIN do setor de compras incorreto." }, 401); }
      const pin = String(body.pin || "").trim();
      if (!/^\d{4,8}$/.test(pin)) return json({ erro: "O PIN precisa ter de 4 a 8 números." }, 400);
      for (const outro of Object.keys(PERFIS)) {
        if (outro === perfil) continue;
        const h = await getConfig("lu_pin_" + outro);
        if (h && h === (await hashPerfil(outro, pin))) return json({ erro: "Esse PIN já é o do " + PERFIS[outro] + ". Escolha outro." }, 400);
      }
      await db.from("config").upsert({ chave: "lu_pin_" + perfil, valor: await hashPerfil(perfil, pin) }, { onConflict: "chave" });
      return json({ ok: true });
    }

    // Abrir o link do cadastro
    let mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Este link não é válido." }, 404);
      const lk = l as Link;
      const { data: lu } = await db.from("lu_luaus").select("*").eq("id", lk.luau_id).single();
      const st = statusLink(lk);
      const empresa = await getConfig("empresa");
      // Link já usado: reabrir mostra o ingresso (enquanto valer para o Luau da vez)
      const ingresso = st === "usado" && lk.cadastro_id ? await ingressoDoCadastro(lk.cadastro_id, luau) : null;
      return json({ empresa: empresa || "", status: st, origem: lk.origem, tipo: lk.tipo, tipo_nome: TIPOS[lk.tipo], taxa: lk.tipo === "normal" ? TAXA : 0, taxa_ate: TAXA_ATE, luau: (lu as Luau).data, luau_fmt: fmtData((lu as Luau).data), pede_observacao: lk.origem !== "palco", ingresso });
    }

    // Recuperar o ingresso pelo documento + data de nascimento (para quem não guardou o link ou cadastrou pelo QR do palco)
    if (p === "/api/ingresso" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const NAO_ACHOU = "Não achamos cortesia para esse documento e data de nascimento no Luau de " + fmtData(luau.data) + ".";
      const doc = normDoc(body.documento);
      const nascimento = String(body.nascimento || "");
      if (!doc || !dataOk(nascimento)) return json({ erro: "Digite o CPF ou RG e a data de nascimento." }, 400);
      const q = doc.cpf ? db.from("lu_pessoas").select("*").eq("cpf", doc.cpf) : db.from("lu_pessoas").select("*").eq("rg", doc.rg!);
      const { data: pes } = await q.maybeSingle();
      if (!pes || (pes as Pessoa).nascimento !== nascimento) { await espera(400); return json({ erro: NAO_ACHOU }, 404); }
      const { data: cad } = await db.from("lu_cadastros").select("id").eq("luau_id", luau.id).eq("pessoa_id", (pes as Pessoa).id).in("status", ["aguardando", "presente"]).maybeSingle();
      const ingresso = cad ? await ingressoDoCadastro((cad as { id: string }).id, luau) : null;
      if (!ingresso) { await espera(400); return json({ erro: NAO_ACHOU }, 404); }
      await log("publico", "recuperar_ingresso", { cadastro_id: (cad as { id: string }).id });
      return json({ ok: true, ingresso });
    }

    // Documento primeiro: se já tem cadastro, devolve os dados para pré-preencher
    mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})\/consultar$/);
    if (mm && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const q = doc.cpf ? db.from("lu_pessoas").select("*").eq("cpf", doc.cpf) : db.from("lu_pessoas").select("*").eq("rg", doc.rg!);
      const { data: pes } = await q.maybeSingle();
      if (!pes) return json({ encontrado: false, documento: doc.cpf || doc.rg, tipo_doc: doc.cpf ? "CPF" : "RG" });
      const pp = pes as Pessoa;
      return json({ encontrado: true, documento: doc.cpf || doc.rg, tipo_doc: doc.cpf ? "CPF" : "RG", nome: pp.nome, telefone: pp.telefone, nascimento: pp.nascimento });
    }

    // Concluir o cadastro (é aqui que o link vira "usado")
    mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})\/cadastro$/);
    if (mm && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (FECHADO) return FECHADO;
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Este link não é válido." }, 404);
      const lk = l as Link;
      const st = statusLink(lk);
      if (st === "usado") return json({ erro: "Este link já foi usado." }, 400);
      if (st === "expirado") return json({ erro: "Este link venceu. Peça um novo." }, 400);
      if (lk.luau_id !== luau.id) return json({ erro: "Este link era de outra semana. Peça um novo." }, 400);
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const nome = limpa(body.nome);
      if (nome.length < 3 || !nome.includes(" ")) return json({ erro: "Escreva o nome completo." }, 400);
      const telefone = normTel(body.telefone);
      if (!telefone) return json({ erro: ERRO_TEL }, 400);
      const nascimento = String(body.nascimento || "");
      if (!dataOk(nascimento) || nascimento >= luau.data || nascimento < "1900-01-01") return json({ erro: "Data de nascimento inválida." }, 400);
      const observacao = limpa(body.observacao, 200) || null;
      if (lk.origem !== "palco" && !observacao) return json({ erro: "Escreva por que você tem acesso ao Vip (ex.: sua profissão ou parceria)." }, 400);

      // Pessoa: pelo documento; se não achar, por telefone + nascimento (mesma pessoa com o outro documento)
      let pes: Pessoa | null = null;
      {
        const q = doc.cpf ? db.from("lu_pessoas").select("*").eq("cpf", doc.cpf) : db.from("lu_pessoas").select("*").eq("rg", doc.rg!);
        pes = ((await q.maybeSingle()).data as Pessoa | null) || null;
      }
      let juntou = false;
      if (!pes) {
        const { data: igual } = await db.from("lu_pessoas").select("*").eq("telefone", telefone).eq("nascimento", nascimento).limit(1).maybeSingle();
        if (igual) {
          const ig = igual as Pessoa;
          if ((doc.cpf && !ig.cpf) || (doc.rg && !ig.rg)) { pes = ig; juntou = true; }
        }
      }
      const dadosPessoa = { nome, nome_busca: normBusca(nome), telefone, nascimento, status: "ativo", atualizado_em: agora, ...(doc.cpf ? { cpf: doc.cpf } : {}), ...(doc.rg ? { rg: doc.rg } : {}) };
      if (pes) {
        const { data: upd, error } = await db.from("lu_pessoas").update(dadosPessoa).eq("id", pes.id).select("*").single();
        if (error || !upd) return json({ erro: "Não consegui atualizar o cadastro. Tente de novo." }, 500);
        pes = upd as Pessoa;
      } else {
        const { data: ins, error } = await db.from("lu_pessoas").insert(dadosPessoa).select("*").single();
        if (error || !ins) return json({ erro: error?.code === "23505" ? "Esse documento já está cadastrado." : "Não consegui salvar o cadastro. Tente de novo." }, 500);
        pes = ins as Pessoa;
      }
      // Já está na lista desta semana?
      const { data: ja } = await db.from("lu_cadastros").select("id,status,tipo").eq("luau_id", luau.id).eq("pessoa_id", pes.id).maybeSingle();
      if (ja && ja.status !== "removido") return json({ erro: "Você já está na lista do Luau de " + fmtData(luau.data) + " (" + TIPOS[ja.tipo] + ")." }, 400);
      const divergente = !!lk.telefone_destino && telefone !== lk.telefone_destino;
      const taxaValor = lk.tipo === "normal" ? TAXA : 0;
      const dadosCad = { luau_id: luau.id, pessoa_id: pes.id, link_id: lk.id, origem: lk.origem, tipo: lk.tipo, observacao, telefone_informado: telefone, telefone_divergente: divergente, status: "aguardando", liberado_em: null, liberado_por: null, taxa_recebida: false, desfeito_em: null, desfeito_por: null, criado_em: agora, taxa_valor: taxaValor, entrada_token: novoCodigoEntrada() };
      const { data: cad, error: ec } = ja
        ? await db.from("lu_cadastros").update(dadosCad).eq("id", ja.id).select("*").single()
        : await db.from("lu_cadastros").insert(dadosCad).select("*").single();
      if (ec || !cad) return json({ erro: "Não consegui colocar seu nome na lista. Tente de novo." }, 500);
      // Link usado — só agora
      const { data: marcado } = await db.from("lu_links").update({ usado_em: agora, cadastro_id: cad.id }).eq("id", lk.id).is("usado_em", null).select("id");
      if (!marcado || !marcado.length) { await db.from("lu_cadastros").delete().eq("id", cad.id); return json({ erro: "Este link acabou de ser usado por outra pessoa." }, 400); }
      await log("publico", "cadastro", { cadastro_id: cad.id, origem: lk.origem, tipo: lk.tipo, divergente, juntou, via_qr: !!lk.via_qr });
      return json({ ok: true, nome: pes.nome, tipo: lk.tipo, tipo_nome: TIPOS[lk.tipo], taxa: taxaValor, luau: luau.data, luau_fmt: fmtData(luau.data), documento: docDe(pes), ingresso: ingressoDe(cad as Cadastro & { entrada_token: string }, pes, luau) });
    }

    // ============================================================== autenticadas ===
    const perfil = await autenticar(req);
    if (!perfil) return json({ erro: "PIN inválido." }, 401);
    const body: Record<string, unknown> = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const podeTela = (tela: string) => perfil === tela || perfil === "admin";
    // 09/12/2026: o Coordenador Comercial também opera a portaria (com o próprio PIN; fica registrado como "hugo")
    const podePortaria = podeTela("portaria") || perfil === "hugo";

    // Situação de um link (a tela do QR Code consulta enquanto a pessoa se cadastra)
    mm = p.match(/^\/api\/situacao\/([A-Za-z0-9]{6,12})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Link não encontrado." }, 404);
      const lk = l as Link;
      if (perfil !== "admin" && lk.origem !== perfil) return json({ erro: "Esse link não é deste perfil." }, 403);
      let nome: string | null = null;
      if (lk.cadastro_id) {
        const { data: c } = await db.from("lu_cadastros").select("pessoa_id").eq("id", lk.cadastro_id).maybeSingle();
        if (c) {
          const { data: pp } = await db.from("lu_pessoas").select("nome").eq("id", (c as { pessoa_id: string }).pessoa_id).maybeSingle();
          if (pp) nome = (pp as { nome: string }).nome;
        }
      }
      return json({ status: statusLink(lk), usado_em: lk.usado_em, nome });
    }

    // ------------------------------------------------------------ palco ---
    if (p === "/api/palco" && req.method === "GET") {
      if (!podeTela("palco")) return json({ erro: "Só o palco entra aqui." }, 403);
      const [cota, cotaC, todos] = await Promise.all([cotaPalco(), cotaColab(), linksDoLuau(luau, "palco")]);
      const links = todos.filter((l) => l.tipo === "premium");
      const linksC = todos.filter((l) => l.tipo === "normal");
      return json({
        luau: luau.data, luau_fmt: fmtData(luau.data), recarga_em: expiraPalco(luau.data), taxa: TAXA,
        // sorteio (campos antigos mantidos para a tela antiga continuar funcionando)
        cota, usados: links.length, restantes: Math.max(0, cota - links.length), links,
        colab: { cota: cotaC, usados: linksC.length, restantes: Math.max(0, cotaC - linksC.length), links: linksC },
      });
    }
    if (p === "/api/palco/enviar" && req.method === "POST") {
      if (FECHADO) return FECHADO;
      if (!podeTela("palco")) return json({ erro: "Só o palco entra aqui." }, 403);
      const aba = String(body.aba || "sorteio");
      const tipo = ABA_TIPO[aba];
      if (!tipo) return json({ erro: "Aba inválida." }, 400);
      const { telefone, erro } = lerTelefone(body);
      if (erro) return json({ erro }, 400);
      const cota = aba === "colab" ? await cotaColab() : await cotaPalco();
      const { count } = await db.from("lu_links").select("id", { count: "exact", head: true }).eq("luau_id", luau.id).eq("origem", "palco").eq("tipo", tipo);
      if ((count || 0) >= cota) return json({ erro: "A cota " + (aba === "colab" ? "dos colaboradores" : "do sorteio") + " desta semana acabou (" + cota + " links). Recarrega sábado às 3h30." }, 400);
      if (telefone) {
        const { data: repetido } = await db.from("lu_links").select("id").eq("luau_id", luau.id).eq("telefone_destino", telefone).is("usado_em", null).gt("expira_em", agora).maybeSingle();
        if (repetido) return json({ erro: "Esse número já recebeu um link esta semana que ainda não foi usado." }, 400);
      }
      const l = await gerarLink(luau, "palco", tipo, telefone, perfil, limpa(body.nota, 80) || null, !!body.qr);
      if (!l) return json({ erro: "Não consegui gerar o link." }, 500);
      await log(perfil, aba === "colab" ? "link_palco_colab" : "link_palco", { link_id: l.id, telefone, via_qr: !!body.qr });
      return json({ ok: true, link: linkSaida(l, luau), restantes: Math.max(0, cota - (count || 0) - 1) });
    }

    // ------------------------------------------------------------- hugo ---
    if (p === "/api/hugo" && req.method === "GET") {
      if (!podeTela("hugo")) return json({ erro: "Só o Coordenador Comercial entra aqui." }, 403);
      const links = await linksDoLuau(luau, "hugo");
      return json({ luau: luau.data, luau_fmt: fmtData(luau.data), taxa: TAXA, gerados: links.length, usados: links.filter((l) => l.status === "usado").length, vence_em: expiraHugo(luau.data), links });
    }
    // Lista do Luau da vez, só para consulta: sem documento, nascimento, telefone ou observação
    if (p === "/api/hugo/lista" && req.method === "GET") {
      if (!podeTela("hugo")) return json({ erro: "Só o Coordenador Comercial entra aqui." }, 403);
      const lista = await listaDoLuau(luau);
      const r = resumoLista(lista);
      return json({
        luau: luau.data, luau_fmt: fmtData(luau.data),
        resumo: { total: r.total, aguardando: r.aguardando, presentes: r.presentes, premium: r.premium, normal: r.normal, camarote: r.camarote, por_origem: r.por_origem },
        lista: lista.map((c) => ({ id: c.id, nome: c.nome, nome_busca: c.nome_busca, tipo: c.tipo, tipo_nome: c.tipo_nome, origem: c.origem, status: c.status, liberado_em: c.liberado_em })),
      });
    }
    if (p === "/api/hugo/enviar" && req.method === "POST") {
      if (FECHADO) return FECHADO;
      if (!podeTela("hugo")) return json({ erro: "Só o Coordenador Comercial entra aqui." }, 403);
      const tipo = String(body.tipo || "");
      if (!TIPOS[tipo]) return json({ erro: "Escolha Vip Premium, Vip Camarote ou Taxa de serviço." }, 400);
      const { telefone, erro } = lerTelefone(body);
      if (erro) return json({ erro }, 400);
      if (telefone) {
        const { data: repetido } = await db.from("lu_links").select("id").eq("luau_id", luau.id).eq("telefone_destino", telefone).is("usado_em", null).gt("expira_em", agora).maybeSingle();
        if (repetido) return json({ erro: "Esse número já recebeu um link esta semana que ainda não foi usado." }, 400);
      }
      const l = await gerarLink(luau, "hugo", tipo, telefone, perfil, limpa(body.nota, 80) || null, !!body.qr);
      if (!l) return json({ erro: "Não consegui gerar o link." }, 500);
      await log(perfil, "link_hugo", { link_id: l.id, telefone, tipo, via_qr: !!body.qr });
      return json({ ok: true, link: linkSaida(l, luau) });
    }

    // --------------------------------------------------------- portaria ---
    if (p === "/api/portaria/lista" && req.method === "GET") {
      if (!podePortaria) return json({ erro: "Só a portaria entra aqui." }, 403);
      const lista = await listaDoLuau(luau);
      return json({ luau: luau.data, luau_fmt: fmtData(luau.data), taxa: TAXA, taxa_ate: TAXA_ATE, fim_taxa: fimTaxa(luau.data), resumo: resumoLista(lista), lista: lista.map((c) => ({ id: c.id, nome: c.nome, nome_busca: c.nome_busca, nascimento: c.nascimento, documento: c.documento, tipo: c.tipo, tipo_nome: c.tipo_nome, taxa: c.taxa, status: c.status, liberado_em: c.liberado_em, liberado_por: c.liberado_por, taxa_recebida: c.taxa_recebida })) });
    }
    if (p === "/api/portaria/liberar" && req.method === "POST") {
      if (FECHADO) return FECHADO;
      if (!podePortaria) return json({ erro: "Só a portaria entra aqui." }, 403);
      if (!uuidOk(body.cadastro_id)) return json({ erro: "Cadastro não informado." }, 400);
      const { data: c } = await db.from("lu_cadastros").select("*").eq("id", String(body.cadastro_id)).eq("luau_id", luau.id).maybeSingle();
      if (!c) return json({ erro: "Esse nome não está na lista deste Luau." }, 404);
      const cc = c as Cadastro;
      if (cc.status === "presente") return json({ erro: "Já entrou às " + new Date(cc.liberado_em!).toLocaleTimeString("pt-BR", { timeZone: "America/Bahia", hour: "2-digit", minute: "2-digit" }) + "." }, 400);
      if (cc.status !== "aguardando") return json({ erro: "Este cadastro não está liberável (" + cc.status + ")." }, 400);
      const semTaxa = cc.tipo === "normal" && !cobraTaxa(luau.data); // depois do fim do open bar: entra sem pagar
      const taxa = cc.tipo === "normal" && !semTaxa;
      if (taxa && !body.taxa_recebida) return json({ erro: "Taxa de serviço: confirme que recebeu os R$ " + taxaDe(cc) + " antes de liberar." }, 400);
      const { data: feito } = await db.from("lu_cadastros").update({ status: "presente", liberado_em: agora, liberado_por: perfil, taxa_recebida: taxa, desfeito_em: null, desfeito_por: null }).eq("id", cc.id).eq("status", "aguardando").select("id");
      if (!feito || !feito.length) return json({ erro: "Este cadastro acabou de ser liberado em outro aparelho." }, 400);
      await log(perfil, "liberar", { cadastro_id: cc.id, tipo: cc.tipo, taxa_recebida: taxa, via: body.via === "qr" ? "qr" : "lista", sem_taxa: semTaxa });
      return json({ ok: true, liberado_em: agora, sem_taxa: semTaxa });
    }

    // Leitura do QR do ingresso. Vip Premium libera na hora; Taxa de serviço espera o "Pagamento realizado, liberar".
    // Sempre devolve os dados para o porteiro conferir o documento (o QR pode estar com outra pessoa).
    if (p === "/api/portaria/qr" && req.method === "POST") {
      if (!podePortaria) return json({ erro: "Só a portaria entra aqui." }, 403);
      const lido = String(body.codigo || "").trim().toUpperCase();
      const codigo = lido.replace(/^LUAU-TOA:/, "");
      if (!/^[A-Z0-9]{16}$/.test(codigo)) return json({ resultado: "invalido", mensagem: "Este QR não é um ingresso do Luau." });
      const { data: c } = await db.from("lu_cadastros").select("*").eq("entrada_token", codigo).maybeSingle();
      if (!c) return json({ resultado: "invalido", mensagem: "Ingresso não encontrado." });
      const cc = c as Cadastro & { entrada_token: string };
      const { data: pp } = await db.from("lu_pessoas").select("*").eq("id", cc.pessoa_id).maybeSingle();
      const pes = pp as Pessoa | null;
      const dados = { cadastro_id: cc.id, nome: pes ? pes.nome : "(excluído)", nascimento: pes ? pes.nascimento : null, documento: pes ? docDe(pes) : null, tipo: cc.tipo, tipo_nome: TIPOS[cc.tipo], taxa: taxaDe(cc) };
      if (cc.luau_id !== luau.id) {
        const { data: outro } = await db.from("lu_luaus").select("data").eq("id", cc.luau_id).maybeSingle();
        return json({ resultado: "outro_luau", mensagem: "Este ingresso é do Luau de " + (outro ? fmtData((outro as { data: string }).data) : "outra semana") + ".", ...dados });
      }
      if (cc.status === "presente") return json({ resultado: "ja_entrou", mensagem: "Já entrou às " + horaBahia(cc.liberado_em!) + ".", liberado_em: cc.liberado_em, ...dados });
      if (cc.status !== "aguardando") return json({ resultado: "cancelado", mensagem: cc.status === "removido" ? "Cortesia cancelada pelo administrativo." : "Cortesia não vale mais (" + cc.status + ").", ...dados });
      if (FECHADO) return FECHADO;
      const semTaxa = cc.tipo === "normal" && !cobraTaxa(luau.data);
      if (cc.tipo === "normal" && !semTaxa) {
        await log(perfil, "qr_lido", { cadastro_id: cc.id, tipo: cc.tipo });
        return json({ resultado: "pagamento", mensagem: "Receber R$ " + taxaDe(cc) + " de taxa de serviço.", ...dados });
      }
      const { data: feito } = await db.from("lu_cadastros").update({ status: "presente", liberado_em: agora, liberado_por: perfil, taxa_recebida: false, desfeito_em: null, desfeito_por: null }).eq("id", cc.id).eq("status", "aguardando").select("id");
      if (!feito || !feito.length) return json({ resultado: "ja_entrou", mensagem: "Acabou de ser liberado em outro aparelho.", ...dados });
      await log(perfil, "liberar", { cadastro_id: cc.id, tipo: cc.tipo, taxa_recebida: false, via: "qr", sem_taxa: semTaxa });
      return json({ resultado: "liberado", mensagem: semTaxa ? "Liberado sem taxa (depois das " + TAXA_ATE + ")." : "Liberado.", sem_taxa: semTaxa, liberado_em: agora, ...dados, taxa: semTaxa ? 0 : dados.taxa });
    }
    // Desfazer não apaga: volta para aguardando com rastro de quem desfez
    if (p === "/api/portaria/desfazer" && req.method === "POST") {
      if (!podePortaria) return json({ erro: "Só a portaria entra aqui." }, 403);
      if (!uuidOk(body.cadastro_id)) return json({ erro: "Cadastro não informado." }, 400);
      const { data } = await db.from("lu_cadastros").update({ status: "aguardando", taxa_recebida: false, desfeito_em: agora, desfeito_por: perfil }).eq("id", String(body.cadastro_id)).eq("luau_id", luau.id).eq("status", "presente").select("id");
      if (!data || !data.length) return json({ erro: "Nada para desfazer." }, 400);
      await log(perfil, "desfazer", { cadastro_id: body.cadastro_id });
      return json({ ok: true });
    }

    // ---------------------------------------------------- administrativo ---
    if (perfil !== "admin") return json({ erro: "Só o administrativo pode fazer isso." }, 403);

    if (p === "/api/painel" && req.method === "GET") {
      const [luaus, pessoas, cads, links, logs, cota, cotaC] = await Promise.all([
        db.from("lu_luaus").select("*").order("data", { ascending: false }).limit(60),
        db.from("lu_pessoas").select("*").order("nome"),
        db.from("lu_cadastros").select("*").order("criado_em", { ascending: false }),
        db.from("lu_links").select("*").order("criado_em", { ascending: false }).limit(500),
        db.from("lu_log").select("*").order("quando", { ascending: false }).limit(300),
        cotaPalco(),
        cotaColab(),
      ]);
      const listaLuaus = (luaus.data || []) as Luau[];
      const luauPorId = new Map<string, Luau>();
      for (const l of listaLuaus) luauPorId.set(l.id, l);
      const todosCads = (cads.data || []) as Cadastro[];
      const porPessoa = new Map<string, Cadastro[]>();
      for (const c of todosCads) { if (!porPessoa.has(c.pessoa_id)) porPessoa.set(c.pessoa_id, []); porPessoa.get(c.pessoa_id)!.push(c); }
      const ultimas8 = listaLuaus.slice(0, 8).map((l) => l.id);
      const base = ((pessoas.data || []) as Pessoa[]).map((pp) => {
        const hist = (porPessoa.get(pp.id) || []).filter((c) => c.status !== "removido").map((c) => ({ id: c.id, luau: luauPorId.get(c.luau_id)?.data || null, origem: c.origem, tipo: c.tipo, status: c.status, observacao: c.observacao, telefone_divergente: c.telefone_divergente, liberado_em: c.liberado_em, liberado_por: c.liberado_por, taxa_recebida: c.taxa_recebida }));
        // Alerta do palco conta só o sorteio (Vip Premium): colaborador do palco pode vir toda semana
        const rec = (orig: string) => hist.filter((h) => h.origem === orig && !(orig === "palco" && h.tipo === "normal") && ultimas8.includes((porPessoa.get(pp.id) || []).find((c) => c.id === h.id)!.luau_id)).length;
        return { ...publico(pp), criado_em: pp.criado_em, historico: hist, total: hist.length, presencas: hist.filter((h) => h.status === "presente").length, faltas: hist.filter((h) => h.status === "nao_compareceu").length, palco_8sem: rec("palco"), hugo_8sem: rec("hugo"), alerta: rec("palco") >= 2 ? "palco_repetido" : rec("hugo") >= 2 ? "hugo_recorrente" : null };
      });
      const listaAtual = await listaDoLuau(luau, true);
      const luausSaida = [];
      for (const l of listaLuaus) {
        const cs = todosCads.filter((c) => c.luau_id === l.id && c.status !== "removido");
        const pres = cs.filter((c) => c.status === "presente");
        luausSaida.push({ id: l.id, data: l.data, status: l.status, fechado_em: l.fechado_em, total: cs.length, presentes: pres.length, nao_compareceu: cs.filter((c) => c.status === "nao_compareceu").length, premium: pres.filter((c) => c.tipo === "premium").length, normal: pres.filter((c) => c.tipo === "normal").length, camarote: pres.filter((c) => c.tipo === "camarote").length, taxa_recebida: pres.filter((c) => c.tipo === "normal" && c.taxa_recebida).reduce((s, c) => s + taxaDe(c), 0), palco: cs.filter((c) => c.origem === "palco").length, hugo: cs.filter((c) => c.origem === "hugo").length, admin: cs.filter((c) => c.origem === "admin").length });
      }
      return json({
        luau: luau.data, luau_fmt: fmtData(luau.data), taxa: TAXA, taxa_ate: TAXA_ATE, cota_palco: cota, cota_colab: cotaC,
        expira_hugo: expiraHugo(luau.data), expira_palco: expiraPalco(luau.data),
        lista: listaAtual, resumo: resumoLista(listaAtual), luaus: luausSaida, pessoas: base,
        links: ((links.data || []) as Link[]).map((l) => ({ ...linkSaida(l, luauPorId.get(l.luau_id) || luau) })),
        log: logs.data || [],
      });
    }

    // Lista de um Luau antigo (exportação)
    mm = p.match(/^\/api\/luaus\/([0-9a-f-]{36})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_luaus").select("*").eq("id", mm[1]).maybeSingle();
      if (!l) return json({ erro: "Luau não encontrado." }, 404);
      const lista = await listaDoLuau(l as Luau, true);
      return json({ luau: (l as Luau).data, status: (l as Luau).status, resumo: resumoLista(lista), lista });
    }

    // Links do próprio administrativo (origem "admin"; vencem sábado 3h30 como os do Hugo)
    if (p === "/api/admin/enviar" && req.method === "POST") {
      if (FECHADO) return FECHADO;
      const tipo = String(body.tipo || "");
      if (!TIPOS[tipo]) return json({ erro: "Escolha Vip Premium, Vip Camarote ou Taxa de serviço." }, 400);
      const { telefone, erro } = lerTelefone(body);
      if (erro) return json({ erro }, 400);
      const l = await gerarLink(luau, "admin", tipo, telefone, perfil, limpa(body.nota, 80) || null, !!body.qr);
      if (!l) return json({ erro: "Não consegui gerar o link." }, 500);
      await log(perfil, "link_admin", { link_id: l.id, telefone, tipo, nota: l.nota, via_qr: !!body.qr });
      return json({ ok: true, link: linkSaida(l, luau) });
    }

    // Cadastro manual (adm pode tudo, com motivo obrigatório; fica no log)
    if (p === "/api/admin/cadastro" && req.method === "POST") {
      if (FECHADO) return FECHADO;
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const nome = limpa(body.nome);
      if (nome.length < 3) return json({ erro: "Escreva o nome completo." }, 400);
      const telefone = normTel(body.telefone);
      if (!telefone) return json({ erro: ERRO_TEL }, 400);
      const nascimento = String(body.nascimento || "");
      if (!dataOk(nascimento)) return json({ erro: "Data de nascimento inválida." }, 400);
      const tipo = String(body.tipo || "");
      if (!TIPOS[tipo]) return json({ erro: "Escolha Vip Premium, Vip Camarote ou Taxa de serviço." }, 400);
      const motivo = limpa(body.motivo, 200);
      if (motivo.length < 5) return json({ erro: "Escreva o motivo do cadastro manual." }, 400);
      const q = doc.cpf ? db.from("lu_pessoas").select("*").eq("cpf", doc.cpf) : db.from("lu_pessoas").select("*").eq("rg", doc.rg!);
      let pes = ((await q.maybeSingle()).data as Pessoa | null) || null;
      const dados = { nome, nome_busca: normBusca(nome), telefone, nascimento, status: "ativo", atualizado_em: agora, ...doc };
      if (pes) pes = (await db.from("lu_pessoas").update(dados).eq("id", pes.id).select("*").single()).data as Pessoa;
      else {
        const { data: ins, error } = await db.from("lu_pessoas").insert(dados).select("*").single();
        if (error || !ins) return json({ erro: "Não consegui salvar a pessoa." }, 500);
        pes = ins as Pessoa;
      }
      const { data: ja } = await db.from("lu_cadastros").select("id,status").eq("luau_id", luau.id).eq("pessoa_id", pes.id).maybeSingle();
      if (ja && ja.status !== "removido") return json({ erro: nome + " já está na lista deste Luau." }, 400);
      const dadosCad = { luau_id: luau.id, pessoa_id: pes.id, link_id: null, origem: "admin", tipo, observacao: motivo, telefone_informado: telefone, telefone_divergente: false, status: "aguardando", liberado_em: null, liberado_por: null, taxa_recebida: false, desfeito_em: null, desfeito_por: null, criado_em: agora, taxa_valor: tipo === "normal" ? TAXA : 0, entrada_token: novoCodigoEntrada() };
      const { data: cad, error } = ja ? await db.from("lu_cadastros").update(dadosCad).eq("id", ja.id).select("id").single() : await db.from("lu_cadastros").insert(dadosCad).select("id").single();
      if (error || !cad) return json({ erro: "Não consegui colocar na lista." }, 500);
      await log(perfil, "cadastro_manual", { cadastro_id: cad.id, nome, tipo, motivo });
      return json({ ok: true, id: cad.id });
    }

    // Tirar alguém da lista desta semana (não apaga: status "removido" + log)
    mm = p.match(/^\/api\/admin\/cadastros\/([0-9a-f-]{36})\/remover$/);
    if (mm && req.method === "POST") {
      const motivo = limpa(body.motivo, 200);
      if (motivo.length < 5) return json({ erro: "Escreva o motivo." }, 400);
      const { data } = await db.from("lu_cadastros").update({ status: "removido", desfeito_em: agora, desfeito_por: perfil }).eq("id", mm[1]).in("status", ["aguardando", "presente"]).select("id");
      if (!data || !data.length) return json({ erro: "Cadastro não encontrado ou já fechado." }, 400);
      await log(perfil, "remover_da_lista", { cadastro_id: mm[1], motivo });
      return json({ ok: true });
    }

    // Editar dados da pessoa
    mm = p.match(/^\/api\/admin\/pessoas\/([0-9a-f-]{36})$/);
    if (mm && req.method === "POST") {
      const nome = limpa(body.nome);
      if (nome.length < 3) return json({ erro: "Escreva o nome completo." }, 400);
      const telefone = normTel(body.telefone);
      if (!telefone) return json({ erro: ERRO_TEL }, 400);
      const nascimento = String(body.nascimento || "");
      if (!dataOk(nascimento)) return json({ erro: "Data de nascimento inválida." }, 400);
      const { data, error } = await db.from("lu_pessoas").update({ nome, nome_busca: normBusca(nome), telefone, nascimento, atualizado_em: agora }).eq("id", mm[1]).select("id");
      if (error || !data || !data.length) return json({ erro: "Pessoa não encontrada." }, 400);
      await log(perfil, "editar_pessoa", { pessoa_id: mm[1], nome, telefone });
      return json({ ok: true });
    }
    mm = p.match(/^\/api\/admin\/pessoas\/([0-9a-f-]{36})\/status$/);
    if (mm && req.method === "POST") {
      const st = String(body.status || "");
      if (!["ativo", "inativo"].includes(st)) return json({ erro: "Status inválido." }, 400);
      const { data } = await db.from("lu_pessoas").update({ status: st, atualizado_em: agora }).eq("id", mm[1]).select("id");
      if (!data || !data.length) return json({ erro: "Pessoa não encontrada." }, 400);
      await log(perfil, "status_pessoa", { pessoa_id: mm[1], status: st, motivo: limpa(body.motivo, 200) || null });
      return json({ ok: true });
    }

    // Cotas do palco: sorteio (cota_palco) e colaboradores (cota_colab); manda uma ou as duas
    if (p === "/api/admin/config" && req.method === "POST") {
      const novas: Record<string, number> = {};
      for (const [campo, chave] of [["cota_palco", "lu_cota_palco"], ["cota_colab", "lu_cota_colab"]]) {
        if (body[campo] === undefined || body[campo] === "") continue;
        const v = Number(body[campo]);
        if (!Number.isInteger(v) || v < 0 || v > 999) return json({ erro: "Cota inválida." }, 400);
        novas[chave] = v;
      }
      // Horário em que a Taxa de serviço deixa de ser cobrada (fim do open bar)
      let novoAte: string | null = null;
      if (body.taxa_ate !== undefined && body.taxa_ate !== "") {
        novoAte = String(body.taxa_ate);
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(novoAte)) return json({ erro: "Horário inválido. Use HH:MM, ex.: 23:30." }, 400);
        await db.from("config").upsert({ chave: "lu_taxa_ate", valor: novoAte }, { onConflict: "chave" });
        await log(perfil, "taxa_ate", { taxa_ate: novoAte });
      }
      if (!Object.keys(novas).length) return novoAte ? json({ ok: true }) : json({ erro: "Nenhuma cota informada." }, 400);
      for (const [chave, v] of Object.entries(novas)) await db.from("config").upsert({ chave, valor: String(v) }, { onConflict: "chave" });
      await log(perfil, "cota_palco", { sorteio: novas.lu_cota_palco ?? null, colaboradores: novas.lu_cota_colab ?? null });
      return json({ ok: true });
    }

    // Fechar o Luau da semana na mão (antes do sábado 3h30) — abre o próximo automaticamente
    if (p === "/api/admin/fechar" && req.method === "POST") {
      if (luau.status !== "aberto") return json({ erro: "Este Luau já está fechado." }, 400);
      await fecharLuau(luau, perfil);
      return json({ ok: true });
    }

    return json({ erro: "Rota não encontrada." }, 404);
  } catch (e) {
    return json({ erro: "Erro interno: " + String(e) }, 500);
  }
});
