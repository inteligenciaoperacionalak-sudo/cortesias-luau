// Cortesias Tôa Tôa — API (função "luau": o endereço foi mantido para não quebrar links já enviados)
// Vários eventos, cada um com a sua configuração (ct_eventos): frequência (toda semana / data única), horários,
// open bar, tipos de cortesia e usuários. O Luau é o evento "luau".
//
// Conceitos
//   - Evento: configuração + status manual (ativo/inativo). "Acontecendo" = ativo e dentro da noite da edição (calculado).
//   - Edição: uma noite do evento (tabela lu_luaus, uma linha por evento+data). A edição "da vez" é a próxima que ainda
//     não encerrou. No encerramento (fecha_dias + fecha_hora depois do dia do evento; Luau: sábado 3:30) os links vencem,
//     quem não entrou vira "não compareceu" e abre a edição seguinte. Evento de data única vira inativo sozinho.
//   - Tipo de cortesia: nome, cor, taxa (0 = grátis), "cobra só até o fim do open bar".
//   - Usuário (por evento): abas de geração (tipo, cota por edição, pede observação, alerta de repetição, mensagem),
//     ver lista (não/resumida/completa), opera portaria, administra o evento.
//   - Login (ct_logins): o PIN. Vários usuários de eventos diferentes podem usar o mesmo login (= mesmo PIN).
//     hash = sha256(prefixo + pin); logins do Luau mantêm o prefixo antigo "luau:<perfil>:".
//     Login "casa" (diretoria) administra todos os eventos e vê a base inteira.
//   - Criar/trocar PIN exige o PIN do setor de compras (config.admin_pin).
//   - O QR do ingresso leva "<prefixo do evento>:<código de 16>" (Luau: LUAU-TOA). Só a portaria, com PIN, libera.
//   - A taxa de um cadastro é guardada (lu_cadastros.taxa_valor): mudar a configuração não muda o que já foi feito.
//   - O horário do fim do open bar é informação interna: não vai para telas/mensagens do convidado.
// Histórico do Luau: 05/11 telefone opcional; 26/11 taxa R$ 50 e link por QR; 06/12 Taxa de serviço, abas do palco e
// ingresso com QR; 09/12 coordenador opera a portaria, Vip Camarote, taxa só até o fim do open bar, encerramento 3:30,
// e o sistema vira Cortesias Tôa Tôa (eventos).

import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-pin, x-perfil, x-usuario, x-evento, x-como",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const FUSO_MS = 3 * 3600 * 1000; // Bahia = UTC-3, sem horário de verão
const CORES = ["amarelo", "marinho", "laranja", "verde", "vermelho", "areia"];
const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const DIAS_CURTO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

type Tipo = { codigo: string; nome: string; cor: string; taxa: number; so_open_bar: boolean; beneficio?: string };
type Aba = { id: string; rotulo: string; tipo: string; cota: number | null; pede_obs: boolean; alerta: boolean; mensagem?: string | null };
type Usuario = { codigo: string; nome: string; login_id: string | null; abas: Aba[]; lista: string; portaria: boolean; admin: boolean };
type Evento = {
  id: string; slug: string; nome: string; status: string; frequencia: string; dia_semana: number | null; data: string | null;
  hora_inicio: string; fecha_dias: number; fecha_hora: string; open_bar: boolean; open_bar_ate: string | null; qr_prefixo: string;
  tipos: Tipo[]; usuarios: Usuario[]; ordem: number;
};
type Login = { id: string; nome: string; prefixo: string; pin_hash: string | null; casa: boolean };
type Edicao = { id: string; evento_id: string; data: string; status: string; aberto_em: string; fechado_em: string | null; fechado_por: string | null };
type Pessoa = { id: string; cpf: string | null; rg: string | null; nome: string; nome_busca: string; telefone: string; nascimento: string; status: string; criado_em: string; atualizado_em: string };
type Link = { id: string; token: string; luau_id: string; evento_id: string; origem: string; aba: string | null; tipo: string; telefone_destino: string | null; nota: string | null; gerado_por: string; criado_em: string; expira_em: string; usado_em: string | null; cadastro_id: string | null; via_qr: boolean; cancelado_em: string | null; cancelado_por: string | null };
type Cadastro = { id: string; luau_id: string; evento_id: string; pessoa_id: string; link_id: string | null; origem: string; tipo: string; observacao: string | null; telefone_informado: string; telefone_divergente: boolean; status: string; liberado_em: string | null; liberado_por: string | null; taxa_recebida: boolean; desfeito_em: string | null; desfeito_por: string | null; criado_em: string; taxa_valor: number | null; entrada_token: string | null };
type Quem = { codigo: string; nome: string; casa: boolean; abas: Aba[]; lista: string; portaria: boolean; admin: boolean };

// ------------------------------------------------------------------ util ---
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...CORS } });
async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function getConfig(chave: string): Promise<string | null> {
  const { data } = await db.from("config").select("valor").eq("chave", chave).maybeSingle();
  return data ? data.valor : null;
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uuidOk = (v: unknown) => /^[0-9a-f-]{36}$/.test(String(v || ""));
const dataOk = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !isNaN(Date.parse(String(v)));
const horaOk = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
const limpa = (v: unknown, max = 80) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const normBusca = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
const isoDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtData = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
const horaBahia = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Bahia", hour: "2-digit", minute: "2-digit" });
const diaDaSemana = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const slugify = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
function gerarToken(tamanho = 8): string {
  const arr = new Uint8Array(tamanho);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => ALFABETO[b % ALFABETO.length]).join("");
}

const ERRO_TEL = "Telefone inválido. Digite DDD + número completo, ex.: 73 99999-9999 (sem o 55).";
function normTel(v: unknown): string | null {
  let d = String(v ?? "").replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (!/^[1-9][1-9]/.test(d)) return null;
  if (d.length === 11 && d[2] === "9") return d;
  if (d.length === 10 && /[2-5]/.test(d[2])) return d;
  return null;
}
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
const pessoaPorDoc = (doc: { cpf?: string; rg?: string }) =>
  (doc.cpf ? db.from("lu_pessoas").select("*").eq("cpf", doc.cpf) : db.from("lu_pessoas").select("*").eq("rg", doc.rg!)).maybeSingle();

// ------------------------------------------------- eventos e logins (cache) ---
// A configuração muda pouco: fica 10 s na memória da função (menos idas ao banco = telas mais rápidas).
let cacheEventos: { lista: Evento[]; em: number } | null = null;
let cacheLogins: { lista: Login[]; em: number } | null = null;
async function eventos(forcar = false): Promise<Evento[]> {
  if (!forcar && cacheEventos && Date.now() - cacheEventos.em < 10e3) return cacheEventos.lista;
  const { data } = await db.from("ct_eventos").select("*").order("ordem").order("criado_em");
  cacheEventos = { lista: (data || []) as Evento[], em: Date.now() };
  return cacheEventos.lista;
}
async function logins(forcar = false): Promise<Login[]> {
  if (!forcar && cacheLogins && Date.now() - cacheLogins.em < 10e3) return cacheLogins.lista;
  const { data } = await db.from("ct_logins").select("*");
  cacheLogins = { lista: (data || []) as Login[], em: Date.now() };
  return cacheLogins.lista;
}
const limparCache = () => { cacheEventos = null; cacheLogins = null; cacheEd.clear(); };
const tipoDe = (ev: Evento, codigo: string): Tipo => ev.tipos.find((t) => t.codigo === codigo) || { codigo, nome: codigo, cor: "areia", taxa: 0, so_open_bar: false };
function nomeDe(ev: Evento, codigo: string | null): string {
  if (!codigo) return "";
  if (codigo === "casa") return "Diretoria";
  if (codigo === "publico") return "Convidado";
  if (codigo === "sistema") return "Sistema";
  return ev.usuarios.find((u) => u.codigo === codigo)?.nome || codigo;
}

// ------------------------------------------------------------- horários ---
const hm = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
// Dia (AAAA-MM-DD) + hora da Bahia (+ dias) → instante em ms UTC
const instante = (dia: string, hora: string, somaDias = 0) => Date.parse(dia + "T00:00:00Z") + somaDias * 864e5 + hm(hora) * 60e3 + FUSO_MS;
const fechamentoMs = (ev: Evento, data: string) => instante(data, ev.fecha_hora, ev.fecha_dias);
const inicioMs = (ev: Evento, data: string) => instante(data, ev.hora_inicio);
// Fim do open bar: horário menor que o início do evento conta como madrugada do dia seguinte
function fimTaxaMs(ev: Evento, data: string): number | null {
  if (!ev.open_bar || !ev.open_bar_ate) return null;
  return instante(data, ev.open_bar_ate, hm(ev.open_bar_ate) < hm(ev.hora_inicio) ? 1 : 0);
}
// Taxa deste tipo ainda é cobrada agora?
function cobraAgora(ev: Evento, t: Tipo, data: string): boolean {
  if (!t.so_open_bar) return true;
  const fim = fimTaxaMs(ev, data);
  return fim === null || Date.now() < fim;
}
// Edição "da vez": evento semanal = a ocorrência mais recente do dia da semana, ou a próxima se essa já encerrou
function edicaoAtual(ev: Evento): string {
  if (ev.frequencia === "unica") return ev.data!;
  const t = new Date(Date.now() - FUSO_MS);
  const hoje = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
  const volta = (t.getUTCDay() - (ev.dia_semana ?? 5) + 7) % 7;
  let d = isoDia(hoje - volta * 864e5);
  if (Date.now() >= fechamentoMs(ev, d)) d = isoDia(Date.parse(d + "T00:00:00Z") + 7 * 864e5);
  return d;
}
const encerrado = (ev: Evento, data: string) => Date.now() >= fechamentoMs(ev, data);
const acontecendo = (ev: Evento, data: string) => ev.status === "ativo" && Date.now() >= inicioMs(ev, data) && !encerrado(ev, data);

// Resumo do evento para as telas
function evInfo(ev: Evento, data: string) {
  const fim = fimTaxaMs(ev, data);
  return {
    slug: ev.slug, nome: ev.nome, status: ev.status, frequencia: ev.frequencia, acontecendo: acontecendo(ev, data),
    encerrado: ev.frequencia === "unica" && encerrado(ev, data),
    edicao: data, edicao_fmt: fmtData(data), dia: DIAS_CURTO[diaDaSemana(data)], dia_longo: DIAS[diaDaSemana(data)],
    inicio: ev.hora_inicio, fecha_em: new Date(fechamentoMs(ev, data)).toISOString(),
    fim_taxa: fim ? new Date(fim).toISOString() : null, taxa_ate: ev.open_bar ? ev.open_bar_ate : null,
    qr_prefixo: ev.qr_prefixo,
    tipos: ev.tipos.map((t) => ({ codigo: t.codigo, nome: t.nome, cor: t.cor, taxa: t.taxa, so_open_bar: t.so_open_bar, beneficio: t.beneficio || "" })),
    usuarios: ev.usuarios.map((u) => ({ codigo: u.codigo, nome: u.nome })),
  };
}

// ------------------------------------------------------------- edições ---
const cacheEd = new Map<string, { ed: Edicao; ate: number }>();
async function garantirEdicao(ev: Evento, data: string): Promise<Edicao> {
  const busca = () => db.from("lu_luaus").select("*").eq("evento_id", ev.id).eq("data", data).maybeSingle();
  const { data: l } = await busca();
  if (l) return l as Edicao;
  const { data: novo } = await db.from("lu_luaus").insert({ evento_id: ev.id, data }).select("*").single();
  if (novo) return novo as Edicao;
  return (await busca()).data as Edicao;
}
// Encerra uma edição: aguardando → não compareceu
async function fecharEdicao(ev: Evento, l: Edicao, por: string) {
  const { data: cads } = await db.from("lu_cadastros").select("id,status").eq("luau_id", l.id);
  const lista = (cads || []) as { id: string; status: string }[];
  const faltaram = lista.filter((c) => c.status === "aguardando").map((c) => c.id);
  if (faltaram.length) await db.from("lu_cadastros").update({ status: "nao_compareceu" }).in("id", faltaram);
  await db.from("lu_luaus").update({ status: "fechado", fechado_em: new Date().toISOString(), fechado_por: por }).eq("id", l.id).eq("status", "aberto");
  await db.from("lu_log").insert({ evento_id: ev.id, perfil: por, acao: "fechar_luau", detalhes: { luau: l.data, presentes: lista.filter((c) => c.status === "presente").length, nao_compareceu: faltaram.length } });
  cacheEd.delete(ev.id);
}
// Manutenção "por demanda" (com 30 s de memória): encerra edições vencidas e garante a da vez
async function edicaoDe(ev: Evento): Promise<Edicao> {
  const data = edicaoAtual(ev);
  const c = cacheEd.get(ev.id);
  if (c && c.ed.data === data && Date.now() < c.ate && !(ev.frequencia === "unica" && encerrado(ev, data))) return c.ed;
  const { data: abertos } = await db.from("lu_luaus").select("*").eq("evento_id", ev.id).eq("status", "aberto");
  for (const l of (abertos || []) as Edicao[]) if (encerrado(ev, l.data)) await fecharEdicao(ev, l, "sistema");
  const ed = await garantirEdicao(ev, data);
  if (ev.frequencia === "unica" && encerrado(ev, data) && ev.status === "ativo") {
    await db.from("ct_eventos").update({ status: "inativo", atualizado_em: new Date().toISOString() }).eq("id", ev.id);
    await db.from("lu_log").insert({ evento_id: ev.id, perfil: "sistema", acao: "evento_encerrado", detalhes: { data } });
    ev.status = "inativo";
    cacheEventos = null;
  }
  cacheEd.set(ev.id, { ed, ate: Date.now() + 30e3 });
  return ed;
}
// Motivo para não aceitar nada novo (link, cadastro, liberação) nesta edição
function bloqueio(ev: Evento, ed: Edicao): string | null {
  if (ev.status !== "ativo") return ev.nome + " não está ativo no momento.";
  if (ed.status !== "aberto") return ev.frequencia === "unica" ? ev.nome + " já foi encerrado." : "A lista de " + fmtData(ed.data) + " já foi fechada. A próxima abre depois do encerramento.";
  return null;
}

// ---------------------------------------------------------------- login ---
const confere = async (l: Login, pin: string) => !!l.pin_hash && (await sha256(l.prefixo + pin)) === l.pin_hash;
// Inativar nomes na portaria: diretoria/administrativo e quem distribui cortesias e opera a portaria (Coordenador). O porteiro não.
const podeInativar = (q: Quem) => q.admin || (q.portaria && q.abas.length > 0);
const quemCasa = (codigo: string, nome: string, abas: Aba[] = []): Quem => ({ codigo, nome, casa: true, abas, lista: "completa", portaria: true, admin: true });
async function autenticar(req: Request, ev: Evento): Promise<Quem | null> {
  const codigo = req.headers.get("x-usuario") || req.headers.get("x-perfil") || "";
  const pin = req.headers.get("x-pin") || "";
  if (!codigo || !pin) return null;
  const todos = await logins();
  if (codigo === "casa") {
    for (const l of todos.filter((x) => x.casa)) {
      if (await confere(l, pin)) {
        // Diretoria abrindo a tela de um usuário (x-como): entra como esse usuário
        const como = req.headers.get("x-como") || "";
        const alvo = como ? ev.usuarios.find((x) => x.codigo === como) : null;
        if (alvo) {
          // Entra exatamente como o usuário é (mesmas abas, cotas, lista e portaria); só vira diretoria se o próprio usuário for a diretoria
          const lA = todos.find((x) => x.id === alvo.login_id);
          if (lA && lA.casa) return quemCasa(alvo.codigo, alvo.nome, alvo.abas || []);
          return { codigo: alvo.codigo, nome: alvo.nome, casa: false, abas: alvo.abas || [], lista: alvo.lista || "nao", portaria: !!alvo.portaria, admin: !!alvo.admin };
        }
        // Se a diretoria tem usuário neste evento, age com ele (ex.: "admin" no Luau)
        const u = ev.usuarios.find((x) => x.login_id === l.id);
        return quemCasa(u ? u.codigo : "casa", u ? u.nome : "Diretoria", u ? u.abas || [] : []);
      }
    }
    await espera(400);
    return null;
  }
  const u = ev.usuarios.find((x) => x.codigo === codigo);
  const l = u && todos.find((x) => x.id === u.login_id);
  if (!u || !l || !(await confere(l, pin))) { await espera(400); return null; }
  if (l.casa) return quemCasa(u.codigo, u.nome, u.abas || []);
  return { codigo: u.codigo, nome: u.nome, casa: false, abas: u.abas || [], lista: u.lista || "nao", portaria: !!u.portaria, admin: !!u.admin };
}
async function pinCompras(v: unknown): Promise<string | null> {
  const h = await getConfig("admin_pin");
  if (!h) return "O PIN do setor de compras ainda não foi criado.";
  if ((await sha256(String(v || ""))) !== h) { await espera(400); return "PIN do setor de compras incorreto."; }
  return null;
}
// PIN repetido em outro login?
async function pinEmUso(pin: string, exceto: string | null): Promise<string | null> {
  for (const l of await logins(true)) if (l.id !== exceto && (await confere(l, pin))) return l.nome;
  return null;
}

// --------------------------------------------------------- links e textos ---
function statusLink(l: Link): string {
  if (l.usado_em) return "usado";
  if (l.cancelado_em) return "cancelado";
  if (Date.parse(l.expira_em) < Date.now()) return "expirado";
  return "enviado";
}
function beneficioMsg(t: Tipo): string {
  if (t.taxa > 0) return "entrada pagando só R$ " + t.taxa + " de *" + t.nome.toLowerCase() + "* (na portaria)";
  return "entrada 100% gratuita" + (t.beneficio ? ", com " + t.beneficio : "");
}
function beneficioIngresso(t: Tipo, taxa: number): string {
  if (taxa > 0) return "Pague R$ " + taxa + " de " + t.nome.toLowerCase() + " na portaria";
  return "Entrada 100% gratuita" + (t.beneficio ? " · " + t.beneficio : "");
}
// Mensagem pronta do WhatsApp; "{link}" a tela troca pelo endereço do cadastro
function mensagem(ev: Evento, data: string, t: Tipo, aba: Aba | null): string {
  const chamada = (aba && aba.mensagem) || "Você ganhou uma cortesia *" + t.nome + "*";
  return `${chamada} para o ${ev.nome} de ${DIAS[diaDaSemana(data)]}, ${fmtData(data)} — ${beneficioMsg(t)}.\n\nFaça seu cadastro neste link (vale uma vez só):\n{link}\n\nDepois do cadastro, o seu ingresso com QR Code aparece na tela (dá para salvar na galeria ou em PDF) e fica neste mesmo link. Na portaria, apresente o QR e o documento que você usar no cadastro.`;
}
const abaDe = (ev: Evento, l: { origem: string; aba: string | null }) => l.aba ? ev.usuarios.find((u) => u.codigo === l.origem)?.abas?.find((a) => a.id === l.aba) || null : null;
function linkSaida(l: Link, ev: Evento, data: string) {
  const t = tipoDe(ev, l.tipo);
  const aba = abaDe(ev, l);
  return {
    id: l.id, token: l.token, origem: l.origem, origem_nome: nomeDe(ev, l.origem), aba: l.aba, aba_nome: aba ? aba.rotulo : null,
    tipo: l.tipo, tipo_nome: t.nome, cor: t.cor, taxa: t.taxa, telefone: l.telefone_destino, nota: l.nota, via_qr: !!l.via_qr,
    gerado_por: l.gerado_por, gerado_por_nome: nomeDe(ev, l.gerado_por), criado_em: l.criado_em, expira_em: l.expira_em, usado_em: l.usado_em,
    status: statusLink(l), luau: data, mensagem: mensagem(ev, data, t, aba),
  };
}
async function gerarLink(ev: Evento, ed: Edicao, origem: string, aba: string | null, tipo: string, telefone: string | null, quem: string, nota: string | null, via_qr: boolean) {
  const expira_em = new Date(fechamentoMs(ev, ed.data)).toISOString();
  for (let i = 0; i < 5; i++) {
    const { data, error } = await db.from("lu_links").insert({ token: gerarToken(), luau_id: ed.id, evento_id: ev.id, origem, aba, tipo, telefone_destino: telefone, nota, gerado_por: quem, expira_em, via_qr }).select("*").single();
    if (!error && data) return data as Link;
    if (error && error.code !== "23505") break;
  }
  return null;
}
function lerTelefone(body: Record<string, unknown>): { telefone: string | null; erro?: string } {
  if (body.qr) return { telefone: null };
  if (!String(body.telefone || "").replace(/\D/g, "")) return { telefone: null };
  const t = normTel(body.telefone);
  return t ? { telefone: t } : { telefone: null, erro: ERRO_TEL };
}

// ---------------------------------------------------------------- listas ---
const docDe = (p: Pessoa) => p.cpf ? { tipo: "CPF", numero: p.cpf } : { tipo: "RG", numero: p.rg! };
const taxaDe = (ev: Evento, c: { tipo: string; taxa_valor?: number | null }) => c.taxa_valor ?? tipoDe(ev, c.tipo).taxa;
async function listaDe(ev: Evento, ed: Edicao, comRemovidos = false) {
  const { data: cads } = await db.from("lu_cadastros").select("*").eq("luau_id", ed.id).order("criado_em");
  const lista = ((cads || []) as Cadastro[]).filter((c) => comRemovidos || c.status !== "removido");
  const ids = Array.from(new Set(lista.map((c) => c.pessoa_id)));
  const { data: pes } = ids.length ? await db.from("lu_pessoas").select("*").in("id", ids) : { data: [] };
  const porId = new Map<string, Pessoa>();
  for (const p of (pes || []) as Pessoa[]) porId.set(p.id, p);
  return lista.map((c) => {
    const p = porId.get(c.pessoa_id), t = tipoDe(ev, c.tipo);
    return {
      id: c.id, luau: ed.data, pessoa_id: c.pessoa_id,
      nome: p ? p.nome : "(excluído)", nome_busca: p ? p.nome_busca : "", telefone: p ? p.telefone : c.telefone_informado, nascimento: p ? p.nascimento : null,
      documento: p ? docDe(p) : null,
      origem: c.origem, origem_nome: nomeDe(ev, c.origem), tipo: c.tipo, tipo_nome: t.nome, cor: t.cor, taxa: taxaDe(ev, c), so_open_bar: t.so_open_bar,
      observacao: c.observacao, telefone_divergente: c.telefone_divergente, telefone_informado: c.telefone_informado,
      status: c.status, liberado_em: c.liberado_em, liberado_por: c.liberado_por, liberado_por_nome: nomeDe(ev, c.liberado_por), taxa_recebida: c.taxa_recebida,
      desfeito_em: c.desfeito_em, desfeito_por: c.desfeito_por, criado_em: c.criado_em,
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
type ItemLista = Awaited<ReturnType<typeof listaDe>>[number];
function resumoLista(ev: Evento, lista: ItemLista[]) {
  const ativos = lista.filter((c) => c.status !== "removido");
  const presentes = ativos.filter((c) => c.status === "presente");
  const por_tipo: Record<string, { nome: string; cor: string; total: number; presentes: number }> = {};
  for (const t of ev.tipos) por_tipo[t.codigo] = { nome: t.nome, cor: t.cor, total: 0, presentes: 0 };
  for (const c of ativos) {
    if (!por_tipo[c.tipo]) por_tipo[c.tipo] = { nome: c.tipo_nome, cor: c.cor, total: 0, presentes: 0 };
    por_tipo[c.tipo].total++;
    if (c.status === "presente") por_tipo[c.tipo].presentes++;
  }
  const por_origem: Record<string, { nome: string; total: number }> = {};
  for (const c of ativos) { por_origem[c.origem] = por_origem[c.origem] || { nome: c.origem_nome, total: 0 }; por_origem[c.origem].total++; }
  const pagantes = presentes.filter((c) => c.taxa > 0);
  return {
    total: ativos.length,
    aguardando: ativos.filter((c) => c.status === "aguardando").length,
    presentes: presentes.length,
    nao_compareceu: ativos.filter((c) => c.status === "nao_compareceu").length,
    por_tipo, por_origem,
    taxa_esperada: pagantes.reduce((s, c) => s + c.taxa, 0),
    taxa_recebida: pagantes.filter((c) => c.taxa_recebida).reduce((s, c) => s + c.taxa, 0),
    pagaram: pagantes.filter((c) => c.taxa_recebida).length,
    divergentes: ativos.filter((c) => c.telefone_divergente).length,
  };
}
const log = (ev: Evento | null, perfil: string, acao: string, detalhes: Record<string, unknown>) =>
  db.from("lu_log").insert({ evento_id: ev ? ev.id : null, perfil, acao, detalhes });

// ------------------------------------------------------------- ingresso ---
const novoCodigoEntrada = () => gerarToken(16);
function ingressoDe(ev: Evento, c: Cadastro, p: Pessoa, data: string) {
  const t = tipoDe(ev, c.tipo), taxa = taxaDe(ev, c);
  return {
    codigo: c.entrada_token, qr: ev.qr_prefixo + ":" + c.entrada_token, evento: ev.nome, slug: ev.slug,
    nome: p.nome, tipo: c.tipo, tipo_nome: t.nome, cor: t.cor, taxa, beneficio: beneficioIngresso(t, taxa),
    luau: data, luau_fmt: fmtData(data), dia: DIAS_CURTO[diaDaSemana(data)], dia_longo: DIAS[diaDaSemana(data)],
    documento: docDe(p), status: c.status,
  };
}
// Ingresso de um cadastro, só se a edição ainda está aberta e o cadastro vale (aguardando ou já entrou)
async function ingressoDoCadastro(cadastroId: string) {
  const { data: c } = await db.from("lu_cadastros").select("*").eq("id", cadastroId).maybeSingle();
  if (!c) return null;
  const cc = c as Cadastro;
  if (!["aguardando", "presente"].includes(cc.status)) return null;
  const ev = (await eventos()).find((e) => e.id === cc.evento_id);
  if (!ev) return null;
  const ed = await edicaoDe(ev);
  if (ed.id !== cc.luau_id || ed.status !== "aberto") return null;
  if (!cc.entrada_token) {
    cc.entrada_token = novoCodigoEntrada();
    await db.from("lu_cadastros").update({ entrada_token: cc.entrada_token }).eq("id", cc.id).is("entrada_token", null);
  }
  const { data: p } = await db.from("lu_pessoas").select("*").eq("id", cc.pessoa_id).maybeSingle();
  return p ? ingressoDe(ev, cc, p as Pessoa, ed.data) : null;
}

// ------------------------------------------------------ validação do editor ---
// Recebe o evento inteiro do editor e devolve a linha pronta para salvar (ou um erro em português)
async function validarEvento(b: Record<string, any>, atual: Evento | null): Promise<{ erro?: string; linha?: Record<string, unknown>; pins?: { codigo: string; pin: string }[] }> {
  const e = b.evento || {};
  const nome = limpa(e.nome, 60);
  if (nome.length < 2) return { erro: "Dê um nome ao evento." };
  const status = e.status === "inativo" ? "inativo" : "ativo";
  const frequencia = e.frequencia === "unica" ? "unica" : "semanal";
  const dia_semana = frequencia === "semanal" ? Number(e.dia_semana) : null;
  if (frequencia === "semanal" && !(Number.isInteger(dia_semana) && dia_semana! >= 0 && dia_semana! <= 6)) return { erro: "Escolha o dia da semana do evento." };
  const data = frequencia === "unica" ? String(e.data || "") : null;
  if (frequencia === "unica" && !dataOk(data)) return { erro: "Escolha a data do evento." };
  if (!horaOk(e.hora_inicio)) return { erro: "Horário de início inválido (use HH:MM)." };
  if (!horaOk(e.fecha_hora)) return { erro: "Horário de encerramento inválido (use HH:MM)." };
  const fecha_dias = Number(e.fecha_dias);
  if (!(Number.isInteger(fecha_dias) && fecha_dias >= 0 && fecha_dias <= 6)) return { erro: "Encerramento inválido." };
  if (fecha_dias * 1440 + hm(e.fecha_hora) <= hm(e.hora_inicio)) return { erro: "O encerramento precisa ser depois do início do evento." };
  const open_bar = !!e.open_bar;
  if (open_bar && !horaOk(e.open_bar_ate)) return { erro: "Diga até que horas vai o open bar (HH:MM)." };

  const tiposIn = Array.isArray(b.tipos) ? b.tipos : [];
  if (!tiposIn.length || tiposIn.length > 12) return { erro: "Crie de 1 a 12 tipos de cortesia." };
  const tipos: Tipo[] = [];
  for (const t of tiposIn) {
    const tn = limpa(t.nome, 40);
    if (tn.length < 2) return { erro: "Todo tipo de cortesia precisa de nome." };
    let codigo = String(t.codigo || "").trim() || slugify(tn).replace(/-/g, "_").slice(0, 20) || "tipo";
    if (!/^[a-z0-9_]{1,20}$/.test(codigo)) return { erro: "Código de tipo inválido: " + codigo };
    while (tipos.some((x) => x.codigo === codigo)) codigo = codigo.slice(0, 17) + "_" + gerarToken(2).toLowerCase();
    const taxa = Number(t.taxa || 0);
    if (!(Number.isInteger(taxa) && taxa >= 0 && taxa <= 9999)) return { erro: "Taxa inválida no tipo " + tn + " (use reais inteiros)." };
    tipos.push({ codigo, nome: tn, cor: CORES.includes(t.cor) ? t.cor : "areia", taxa, so_open_bar: taxa > 0 && open_bar && !!t.so_open_bar, beneficio: limpa(t.beneficio, 60) });
  }

  const usIn = Array.isArray(b.usuarios) ? b.usuarios : [];
  if (!usIn.length || usIn.length > 20) return { erro: "Crie de 1 a 20 usuários." };
  const todosLogins = await logins(true);
  const usuarios: Usuario[] = [];
  const pins: { codigo: string; pin: string }[] = [];
  for (const u of usIn) {
    const un = limpa(u.nome, 40);
    if (un.length < 2) return { erro: "Todo usuário precisa de nome." };
    let codigo = String(u.codigo || "").trim() || slugify(un).replace(/-/g, "_").slice(0, 20) || "usuario";
    if (!/^[a-z0-9_]{2,20}$/.test(codigo) || codigo === "casa" || codigo === "publico" || codigo === "sistema") return { erro: "Código de usuário inválido: " + codigo };
    while (usuarios.some((x) => x.codigo === codigo)) codigo = codigo.slice(0, 17) + "_" + gerarToken(2).toLowerCase();
    const abas: Aba[] = [];
    for (const a of Array.isArray(u.abas) ? u.abas : []) {
      if (!tipos.some((t) => t.codigo === a.tipo)) return { erro: "A aba \"" + limpa(a.rotulo, 30) + "\" de " + un + " usa um tipo que não existe." };
      const rotulo = limpa(a.rotulo, 30) || tipos.find((t) => t.codigo === a.tipo)!.nome;
      let id = String(a.id || "").trim() || slugify(rotulo).replace(/-/g, "_").slice(0, 20) || "aba";
      if (!/^[a-z0-9_]{1,20}$/.test(id)) id = "aba";
      while (abas.some((x) => x.id === id)) id = id.slice(0, 17) + "_" + gerarToken(2).toLowerCase();
      const cota = a.cota === null || a.cota === "" || a.cota === undefined ? null : Number(a.cota);
      if (cota !== null && !(Number.isInteger(cota) && cota >= 0 && cota <= 9999)) return { erro: "Cota inválida na aba " + rotulo + "." };
      abas.push({ id, rotulo, tipo: a.tipo, cota, pede_obs: !!a.pede_obs, alerta: !!a.alerta, mensagem: limpa(a.mensagem, 200) });
    }
    let login_id: string | null = null;
    const antigo = atual?.usuarios.find((x) => x.codigo === u.codigo) || null;
    if (u.ligar_login) {
      if (!todosLogins.some((l) => l.id === u.ligar_login)) return { erro: "Login para ligar não encontrado (" + un + ")." };
      login_id = String(u.ligar_login);
    } else if (antigo && antigo.login_id) login_id = antigo.login_id;
    if (u.pin_novo) {
      const pin = String(u.pin_novo).trim();
      if (!/^\d{4,8}$/.test(pin)) return { erro: "O PIN de " + un + " precisa ter de 4 a 8 números." };
      pins.push({ codigo, pin });
    }
    usuarios.push({ codigo, nome: un, login_id, abas, lista: ["nao", "resumida", "completa"].includes(u.lista) ? u.lista : "nao", portaria: !!u.portaria, admin: !!u.admin });
  }
  return {
    pins,
    linha: { nome, status, frequencia, dia_semana, data, hora_inicio: e.hora_inicio, fecha_dias, fecha_hora: e.fecha_hora, open_bar, open_bar_ate: open_bar ? e.open_bar_ate : null, tipos, usuarios, atualizado_em: new Date().toISOString() },
  };
}

// ------------------------------------------------------------------- rotas ---
Deno.serve(async (req: Request) => {
  try {
    const url = new URL(req.url);
    let p = url.pathname.replace(/^\/functions\/v1/, "").replace(/^\/luau/, "");
    if (p === "") p = "/";
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (!p.startsWith("/api/")) return json({ erro: "Rota não encontrada." }, 404);
    const agora = new Date().toISOString();
    const body: Record<string, any> = req.method === "POST" ? await req.json().catch(() => ({})) : {};

    // ================================================================ públicas ===
    // Entrada do sistema: eventos ativos e seus usuários (para escolher quem vai entrar)
    if (p === "/api/eventos" && req.method === "GET") {
      const [lista, ls, empresa] = await Promise.all([eventos(), logins(), getConfig("empresa")]);
      const casa = ls.find((l) => l.casa);
      return json({
        empresa: empresa || "", casa_login: casa ? casa.id : null,
        eventos: lista.filter((ev) => ev.status === "ativo" && !(ev.frequencia === "unica" && encerrado(ev, edicaoAtual(ev)))).map((ev) => {
          const data = edicaoAtual(ev);
          return {
            ...evInfo(ev, data), tipos: undefined, fim_taxa: undefined, taxa_ate: undefined,
            usuarios: ev.usuarios.map((u) => {
              const l = ls.find((x) => x.id === u.login_id);
              return { codigo: u.codigo, nome: u.nome, login: u.login_id, tem_pin: !!(l && l.pin_hash), tela: u.admin || (l && l.casa) ? "painel" : u.abas && u.abas.length ? "distribuir" : u.portaria ? "portaria" : "distribuir" };
            }),
          };
        }),
      });
    }

    // Criar ou trocar o PIN de um usuário (ou da diretoria: usuario "casa"). Exige o PIN do setor de compras.
    if (p === "/api/pin" && req.method === "POST") {
      const erroCompras = await pinCompras(body.admin_pin);
      if (erroCompras) return json({ erro: erroCompras }, 401);
      const pin = String(body.pin || "").trim();
      if (!/^\d{4,8}$/.test(pin)) return json({ erro: "O PIN precisa ter de 4 a 8 números." }, 400);
      const codigo = String(body.usuario || body.perfil || "");
      let login: Login | null = null;
      let ev: Evento | null = null;
      if (codigo === "casa") login = (await logins(true)).find((l) => l.casa) || null;
      else {
        ev = (await eventos(true)).find((e) => e.slug === (req.headers.get("x-evento") || body.evento || "luau")) || null;
        const u = ev?.usuarios.find((x) => x.codigo === codigo);
        if (!ev || !u) return json({ erro: "Usuário não encontrado." }, 400);
        login = (await logins(true)).find((l) => l.id === u.login_id) || null;
        if (!login) {
          const { data: novo } = await db.from("ct_logins").insert({ nome: u.nome, prefixo: "toa:" + gerarToken(10) + ":" }).select("*").single();
          login = novo as Login;
          u.login_id = login.id;
          await db.from("ct_eventos").update({ usuarios: ev.usuarios }).eq("id", ev.id);
        }
      }
      if (!login) return json({ erro: "Login não encontrado." }, 400);
      const dono = await pinEmUso(pin, login.id);
      if (dono) return json({ erro: "Esse PIN já é o de " + dono + ". Escolha outro." }, 400);
      await db.from("ct_logins").update({ pin_hash: await sha256(login.prefixo + pin) }).eq("id", login.id);
      // Compatibilidade: os PINs do Luau continuam também em config (rede de segurança)
      if (login.prefixo.startsWith("luau:")) await db.from("config").upsert({ chave: "lu_pin_" + login.prefixo.split(":")[1], valor: await sha256(login.prefixo + pin) }, { onConflict: "chave" });
      await log(ev, codigo, "trocar_pin", { login: login.nome });
      limparCache();
      return json({ ok: true });
    }

    // Abrir o link do cadastro (o evento vem do próprio link)
    let mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Este link não é válido." }, 404);
      const lk = l as Link;
      const ev = (await eventos()).find((e) => e.id === lk.evento_id);
      if (!ev) return json({ erro: "Este link não é válido." }, 404);
      const [{ data: ed }, empresa] = await Promise.all([db.from("lu_luaus").select("*").eq("id", lk.luau_id).single(), getConfig("empresa")]);
      const data = (ed as Edicao).data, st = statusLink(lk), t = tipoDe(ev, lk.tipo), aba = abaDe(ev, lk);
      const ingresso = st === "usado" && lk.cadastro_id ? await ingressoDoCadastro(lk.cadastro_id) : null;
      return json({
        empresa: empresa || "", status: st, evento: ev.nome, slug: ev.slug, origem: lk.origem, tipo: lk.tipo, tipo_nome: t.nome, cor: t.cor, taxa: t.taxa,
        beneficio: t.beneficio || "", luau: data, luau_fmt: fmtData(data), dia: DIAS_CURTO[diaDaSemana(data)], dia_longo: DIAS[diaDaSemana(data)],
        pede_observacao: aba ? !!aba.pede_obs : lk.origem !== "palco", ingresso,
      });
    }

    // Recuperar ingressos pelo documento + nascimento (todos os eventos com lista aberta)
    if (p === "/api/ingresso" && req.method === "POST") {
      const NAO_ACHOU = "Não achamos cortesia para esse documento e data de nascimento nos eventos desta semana.";
      const doc = normDoc(body.documento);
      const nascimento = String(body.nascimento || "");
      if (!doc || !dataOk(nascimento)) return json({ erro: "Digite o CPF ou RG e a data de nascimento." }, 400);
      const { data: pes } = await pessoaPorDoc(doc);
      if (!pes || (pes as Pessoa).nascimento !== nascimento) { await espera(400); return json({ erro: NAO_ACHOU }, 404); }
      const { data: cads } = await db.from("lu_cadastros").select("id").eq("pessoa_id", (pes as Pessoa).id).in("status", ["aguardando", "presente"]).order("criado_em", { ascending: false }).limit(20);
      const ingressos = (await Promise.all(((cads || []) as { id: string }[]).map((c) => ingressoDoCadastro(c.id)))).filter((x) => x);
      if (!ingressos.length) { await espera(400); return json({ erro: NAO_ACHOU }, 404); }
      await log(null, "publico", "recuperar_ingresso", { pessoa_id: (pes as Pessoa).id, quantos: ingressos.length });
      return json({ ok: true, ingresso: ingressos[0], ingressos });
    }

    // Documento primeiro: se já tem cadastro, devolve os dados para pré-preencher
    mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})\/consultar$/);
    if (mm && req.method === "POST") {
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const { data: pes } = await pessoaPorDoc(doc);
      const base = { documento: doc.cpf || doc.rg, tipo_doc: doc.cpf ? "CPF" : "RG" };
      if (!pes) return json({ encontrado: false, ...base });
      const pp = pes as Pessoa;
      return json({ encontrado: true, ...base, nome: pp.nome, telefone: pp.telefone, nascimento: pp.nascimento });
    }

    // Concluir o cadastro (é aqui que o link vira "usado")
    mm = p.match(/^\/api\/link\/([A-Za-z0-9]{6,12})\/cadastro$/);
    if (mm && req.method === "POST") {
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Este link não é válido." }, 404);
      const lk = l as Link;
      const ev = (await eventos()).find((e) => e.id === lk.evento_id);
      if (!ev) return json({ erro: "Este link não é válido." }, 404);
      const st = statusLink(lk);
      if (st === "usado") return json({ erro: "Este link já foi usado." }, 400);
      if (st === "expirado") return json({ erro: "Este link venceu. Peça um novo." }, 400);
      if (st === "cancelado") return json({ erro: "Este link foi cancelado por quem enviou. Peça um novo." }, 400);
      const ed = await edicaoDe(ev);
      const bloq = bloqueio(ev, ed);
      if (bloq) return json({ erro: bloq }, 400);
      if (lk.luau_id !== ed.id) return json({ erro: "Este link era de outra data. Peça um novo." }, 400);
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const nome = limpa(body.nome);
      if (nome.length < 3 || !nome.includes(" ")) return json({ erro: "Escreva o nome completo." }, 400);
      const telefone = normTel(body.telefone);
      if (!telefone) return json({ erro: ERRO_TEL }, 400);
      const nascimento = String(body.nascimento || "");
      if (!dataOk(nascimento) || nascimento >= ed.data || nascimento < "1900-01-01") return json({ erro: "Data de nascimento inválida." }, 400);
      const observacao = limpa(body.observacao, 200) || null;
      const aba = abaDe(ev, lk);
      if ((aba ? aba.pede_obs : lk.origem !== "palco") && !observacao) return json({ erro: "Escreva como você recebeu este convite de cortesia." }, 400);

      // Pessoa: pelo documento; se não achar, por telefone + nascimento (mesma pessoa com o outro documento)
      let pes = ((await pessoaPorDoc(doc)).data as Pessoa | null) || null;
      let juntou = false;
      if (!pes) {
        const { data: igual } = await db.from("lu_pessoas").select("*").eq("telefone", telefone).eq("nascimento", nascimento).limit(1).maybeSingle();
        if (igual) { const ig = igual as Pessoa; if ((doc.cpf && !ig.cpf) || (doc.rg && !ig.rg)) { pes = ig; juntou = true; } }
      }
      const dadosPessoa = { nome, nome_busca: normBusca(nome), telefone, nascimento, status: "ativo", atualizado_em: agora, ...doc };
      if (pes) {
        const { data: upd, error } = await db.from("lu_pessoas").update(dadosPessoa).eq("id", pes.id).select("*").single();
        if (error || !upd) return json({ erro: "Não consegui atualizar o cadastro. Tente de novo." }, 500);
        pes = upd as Pessoa;
      } else {
        const { data: ins, error } = await db.from("lu_pessoas").insert(dadosPessoa).select("*").single();
        if (error || !ins) return json({ erro: error?.code === "23505" ? "Esse documento já está cadastrado." : "Não consegui salvar o cadastro. Tente de novo." }, 500);
        pes = ins as Pessoa;
      }
      const { data: ja } = await db.from("lu_cadastros").select("id,status,tipo").eq("luau_id", ed.id).eq("pessoa_id", pes.id).maybeSingle();
      if (ja && ja.status !== "removido") return json({ erro: "Você já está na lista de " + fmtData(ed.data) + " (" + tipoDe(ev, ja.tipo).nome + ")." }, 400);
      const divergente = !!lk.telefone_destino && telefone !== lk.telefone_destino;
      const taxaValor = tipoDe(ev, lk.tipo).taxa;
      const dadosCad = { luau_id: ed.id, evento_id: ev.id, pessoa_id: pes.id, link_id: lk.id, origem: lk.origem, tipo: lk.tipo, observacao, telefone_informado: telefone, telefone_divergente: divergente, status: "aguardando", liberado_em: null, liberado_por: null, taxa_recebida: false, desfeito_em: null, desfeito_por: null, criado_em: agora, taxa_valor: taxaValor, entrada_token: novoCodigoEntrada() };
      const { data: cad, error: ec } = ja
        ? await db.from("lu_cadastros").update(dadosCad).eq("id", ja.id).select("*").single()
        : await db.from("lu_cadastros").insert(dadosCad).select("*").single();
      if (ec || !cad) return json({ erro: "Não consegui colocar seu nome na lista. Tente de novo." }, 500);
      const { data: marcado } = await db.from("lu_links").update({ usado_em: agora, cadastro_id: cad.id }).eq("id", lk.id).is("usado_em", null).is("cancelado_em", null).select("id");
      if (!marcado || !marcado.length) { await db.from("lu_cadastros").delete().eq("id", cad.id); return json({ erro: "Este link acabou de ser usado ou foi cancelado." }, 400); }
      await log(ev, "publico", "cadastro", { cadastro_id: cad.id, origem: lk.origem, tipo: lk.tipo, divergente, juntou, via_qr: !!lk.via_qr });
      const ing = ingressoDe(ev, cad as Cadastro, pes, ed.data);
      return json({ ok: true, nome: pes.nome, evento: ev.nome, tipo: lk.tipo, tipo_nome: ing.tipo_nome, taxa: taxaValor, luau: ed.data, luau_fmt: ing.luau_fmt, dia: ing.dia, documento: docDe(pes), ingresso: ing });
    }

    // ============================================================== autenticadas ===
    const ev = (await eventos()).find((e) => e.slug === (req.headers.get("x-evento") || "luau"));
    if (!ev) return json({ erro: "Evento não encontrado." }, 404);
    const quem = await autenticar(req, ev);
    if (!quem) return json({ erro: "PIN inválido." }, 401);
    const ed = await edicaoDe(ev);
    const BLOQ = bloqueio(ev, ed);
    const info = () => evInfo(ev, ed.data);

    // Quem sou eu neste evento (as telas usam para montar botões)
    if (p === "/api/eu" && req.method === "GET") {
      return json({ evento: info(), usuario: { codigo: quem.codigo, nome: quem.nome, casa: quem.casa, lista: quem.lista, portaria: quem.portaria, admin: quem.admin, abas: quem.abas.length } });
    }

    // Situação de um link (a tela do QR Code consulta enquanto a pessoa se cadastra)
    mm = p.match(/^\/api\/situacao\/([A-Za-z0-9]{6,12})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_links").select("*").eq("token", mm[1].toUpperCase()).maybeSingle();
      if (!l) return json({ erro: "Link não encontrado." }, 404);
      const lk = l as Link;
      if (!quem.admin && lk.origem !== quem.codigo) return json({ erro: "Esse link não é seu." }, 403);
      let nome: string | null = null;
      if (lk.cadastro_id) {
        const { data: c } = await db.from("lu_cadastros").select("pessoa_id").eq("id", lk.cadastro_id).maybeSingle();
        if (c) { const { data: pp } = await db.from("lu_pessoas").select("nome").eq("id", (c as { pessoa_id: string }).pessoa_id).maybeSingle(); if (pp) nome = (pp as { nome: string }).nome; }
      }
      return json({ status: statusLink(lk), usado_em: lk.usado_em, nome });
    }

    // ------------------------------------------------------ distribuir links ---
    if (p === "/api/distribuir" && req.method === "GET") {
      const { data: ls } = quem.abas.length ? await db.from("lu_links").select("*").eq("luau_id", ed.id).eq("origem", quem.codigo).is("cancelado_em", null).order("criado_em", { ascending: false }) : { data: [] };
      const links = ((ls || []) as Link[]).map((l) => linkSaida(l, ev, ed.data));
      return json({
        evento: info(), bloqueio: BLOQ, pode_alterar: podeInativar(quem),
        usuario: { codigo: quem.codigo, nome: quem.nome, lista: quem.lista, portaria: quem.portaria, admin: quem.admin },
        abas: quem.abas.map((a) => {
          const t = tipoDe(ev, a.tipo), meus = links.filter((l) => l.aba === a.id);
          return { id: a.id, rotulo: a.rotulo, tipo: a.tipo, tipo_nome: t.nome, cor: t.cor, taxa: t.taxa, beneficio: t.beneficio || "", cota: a.cota, usados: meus.length, restantes: a.cota === null ? null : Math.max(0, a.cota - meus.length), pede_obs: a.pede_obs, links: meus };
        }),
      });
    }
    if (p === "/api/distribuir/enviar" && req.method === "POST") {
      if (BLOQ) return json({ erro: BLOQ }, 400);
      const aba = quem.abas.find((a) => a.id === String(body.aba || ""));
      if (!aba) return json({ erro: "Aba inválida." }, 400);
      const { telefone, erro } = lerTelefone(body);
      if (erro) return json({ erro }, 400);
      let usados = 0;
      if (aba.cota !== null) {
        const { count } = await db.from("lu_links").select("id", { count: "exact", head: true }).eq("luau_id", ed.id).eq("origem", quem.codigo).eq("aba", aba.id).is("cancelado_em", null);
        usados = count || 0;
        if (usados >= aba.cota) return json({ erro: "A cota de " + aba.rotulo + " desta data acabou (" + aba.cota + " links)." }, 400);
      }
      // O mesmo WhatsApp pode receber vários links (ex.: 5 cortesias para um grupo); quem barra repetição é o cadastro (1 documento por data).
      const l = await gerarLink(ev, ed, quem.codigo, aba.id, aba.tipo, telefone, quem.codigo, limpa(body.nota, 80) || null, !!body.qr);
      if (!l) return json({ erro: "Não consegui gerar o link." }, 500);
      await log(ev, quem.codigo, "link", { link_id: l.id, aba: aba.rotulo, tipo: tipoDe(ev, aba.tipo).nome, telefone, via_qr: !!body.qr });
      return json({ ok: true, link: linkSaida(l, ev, ed.data), restantes: aba.cota === null ? null : Math.max(0, aba.cota - usados - 1) });
    }

    // Excluir um link enviado e ainda não usado (volta para a cota). Só o dono do link ou quem administra o evento.
    if (p === "/api/distribuir/cancelar" && req.method === "POST") {
      if (!uuidOk(body.link_id)) return json({ erro: "Link não informado." }, 400);
      const { data: l } = await db.from("lu_links").select("*").eq("id", String(body.link_id)).eq("luau_id", ed.id).maybeSingle();
      if (!l) return json({ erro: "Link não encontrado nesta data." }, 404);
      const lk = l as Link;
      if (lk.origem !== quem.codigo && !quem.admin) return json({ erro: "Esse link não é seu." }, 403);
      if (lk.usado_em) return json({ erro: "Esse link já foi usado no cadastro e não pode ser excluído." }, 400);
      if (lk.cancelado_em) return json({ ok: true });
      const { data: feito } = await db.from("lu_links").update({ cancelado_em: agora, cancelado_por: quem.codigo }).eq("id", lk.id).is("usado_em", null).is("cancelado_em", null).select("id");
      if (!feito || !feito.length) return json({ erro: "Esse link acabou de ser usado no cadastro." }, 400);
      await log(ev, quem.codigo, "cancelar_link", { link_id: lk.id, aba: lk.aba, tipo: tipoDe(ev, lk.tipo).nome, telefone: lk.telefone_destino, nota: lk.nota });
      return json({ ok: true });
    }

    // Alterar a aba/tipo de um link (gerado errado). Se a pessoa já se cadastrou e ainda não entrou, ela muda de lista junto.
    if (p === "/api/distribuir/alterar" && req.method === "POST") {
      if (BLOQ) return json({ erro: BLOQ }, 400);
      if (!podeInativar(quem)) return json({ erro: "Você não pode alterar links." }, 403);
      if (!uuidOk(body.link_id)) return json({ erro: "Link não informado." }, 400);
      const { data: l } = await db.from("lu_links").select("*").eq("id", String(body.link_id)).eq("luau_id", ed.id).maybeSingle();
      if (!l) return json({ erro: "Link não encontrado nesta data." }, 404);
      const lk = l as Link;
      if (lk.origem !== quem.codigo && !quem.admin) return json({ erro: "Esse link não é seu." }, 403);
      if (lk.cancelado_em) return json({ erro: "Esse link foi excluído." }, 400);
      const dono = ev.usuarios.find((u) => u.codigo === lk.origem);
      const nova = (dono?.abas || []).find((a) => a.id === String(body.aba || ""));
      if (!nova) return json({ erro: "Escolha para qual tipo alterar." }, 400);
      if (nova.id === lk.aba) return json({ ok: true });
      if (nova.cota !== null) {
        const { count } = await db.from("lu_links").select("id", { count: "exact", head: true }).eq("luau_id", ed.id).eq("origem", lk.origem).eq("aba", nova.id).is("cancelado_em", null);
        if ((count || 0) >= nova.cota) return json({ erro: "A cota de " + nova.rotulo + " desta data acabou." }, 400);
      }
      const tNovo = tipoDe(ev, nova.tipo);
      let nome: string | null = null;
      if (lk.cadastro_id) {
        const { data: mud } = await db.from("lu_cadastros").update({ tipo: nova.tipo, taxa_valor: tNovo.taxa }).eq("id", lk.cadastro_id).eq("status", "aguardando").select("pessoa_id");
        if (!mud || !mud.length) return json({ erro: "Essa pessoa já entrou (ou foi inativada); não dá mais para alterar." }, 400);
        const { data: pp } = await db.from("lu_pessoas").select("nome").eq("id", (mud[0] as { pessoa_id: string }).pessoa_id).maybeSingle();
        if (pp) nome = (pp as { nome: string }).nome;
      }
      const deAba = abaDe(ev, lk);
      await db.from("lu_links").update({ aba: nova.id, tipo: nova.tipo }).eq("id", lk.id);
      await log(ev, quem.codigo, "alterar_link", { link_id: lk.id, de: deAba ? deAba.rotulo : tipoDe(ev, lk.tipo).nome, para: nova.rotulo, nome, telefone: lk.telefone_destino, nota: lk.nota });
      return json({ ok: true, aba: nova.id });
    }

    // Lista para consulta (resumida: sem documento, nascimento, telefone ou observação)
    if (p === "/api/lista" && req.method === "GET") {
      if (quem.lista === "nao" && !quem.admin) return json({ erro: "Você não tem acesso à lista." }, 403);
      const lista = await listaDe(ev, ed);
      const completa = quem.lista === "completa" || quem.admin;
      return json({
        evento: info(), resumo: resumoLista(ev, lista),
        lista: lista.map((c) => completa ? c : { id: c.id, nome: c.nome, nome_busca: c.nome_busca, tipo: c.tipo, tipo_nome: c.tipo_nome, cor: c.cor, origem: c.origem, origem_nome: c.origem_nome, status: c.status, liberado_em: c.liberado_em }),
      });
    }

    // --------------------------------------------------------- portaria ---
    if (p.startsWith("/api/portaria/") && !quem.portaria) return json({ erro: "Você não opera a portaria deste evento." }, 403);
    if (p === "/api/portaria/lista" && req.method === "GET") {
      const lista = await listaDe(ev, ed);
      return json({ evento: info(), bloqueio: BLOQ, pode_inativar: podeInativar(quem), resumo: resumoLista(ev, lista), lista: lista.map((c) => ({ id: c.id, nome: c.nome, nome_busca: c.nome_busca, nascimento: c.nascimento, documento: c.documento, telefone: c.telefone, ...(podeInativar(quem) ? { origem_nome: c.origem_nome } : {}), tipo: c.tipo, tipo_nome: c.tipo_nome, cor: c.cor, taxa: c.taxa, so_open_bar: c.so_open_bar, status: c.status, liberado_em: c.liberado_em, liberado_por: c.liberado_por, liberado_por_nome: c.liberado_por_nome, taxa_recebida: c.taxa_recebida })) });
    }
    if (p === "/api/portaria/liberar" && req.method === "POST") {
      if (BLOQ) return json({ erro: BLOQ }, 400);
      if (!uuidOk(body.cadastro_id)) return json({ erro: "Cadastro não informado." }, 400);
      const { data: c } = await db.from("lu_cadastros").select("*").eq("id", String(body.cadastro_id)).eq("luau_id", ed.id).maybeSingle();
      if (!c) return json({ erro: "Esse nome não está na lista desta data." }, 404);
      const cc = c as Cadastro;
      if (cc.status === "presente") return json({ erro: "Já entrou às " + horaBahia(cc.liberado_em!) + "." }, 400);
      if (cc.status !== "aguardando") return json({ erro: "Este cadastro não está liberável (" + cc.status + ")." }, 400);
      const valor = taxaDe(ev, cc);
      const semTaxa = valor > 0 && !cobraAgora(ev, tipoDe(ev, cc.tipo), ed.data); // depois do fim do open bar: entra sem pagar
      const cobra = valor > 0 && !semTaxa;
      if (cobra && !body.taxa_recebida) return json({ erro: "Confirme que recebeu os R$ " + valor + " antes de liberar." }, 400);
      const { data: feito } = await db.from("lu_cadastros").update({ status: "presente", liberado_em: agora, liberado_por: quem.codigo, taxa_recebida: cobra, desfeito_em: null, desfeito_por: null }).eq("id", cc.id).eq("status", "aguardando").select("id");
      if (!feito || !feito.length) return json({ erro: "Este cadastro acabou de ser liberado em outro aparelho." }, 400);
      await log(ev, quem.codigo, "liberar", { cadastro_id: cc.id, tipo: cc.tipo, taxa_recebida: cobra, via: body.via === "qr" ? "qr" : "lista", sem_taxa: semTaxa });
      return json({ ok: true, liberado_em: agora, sem_taxa: semTaxa });
    }
    // Leitura do QR do ingresso. Grátis libera na hora; com taxa espera o "Pagamento realizado, liberar".
    if (p === "/api/portaria/qr" && req.method === "POST") {
      const lido = String(body.codigo || "").trim().toUpperCase();
      const m = lido.match(/^(?:[A-Z-]{2,20}:)?([A-Z0-9]{16})$/);
      if (!m) return json({ resultado: "invalido", mensagem: "Este QR não é um ingresso do Tôa Tôa." });
      const { data: c } = await db.from("lu_cadastros").select("*").eq("entrada_token", m[1]).maybeSingle();
      if (!c) return json({ resultado: "invalido", mensagem: "Ingresso não encontrado." });
      const cc = c as Cadastro;
      const evC = cc.evento_id === ev.id ? ev : (await eventos()).find((e) => e.id === cc.evento_id) || ev;
      const { data: pp } = await db.from("lu_pessoas").select("*").eq("id", cc.pessoa_id).maybeSingle();
      const pes = pp as Pessoa | null;
      const tC = tipoDe(evC, cc.tipo);
      const dados = { cadastro_id: cc.id, nome: pes ? pes.nome : "(excluído)", nascimento: pes ? pes.nascimento : null, documento: pes ? docDe(pes) : null, tipo: cc.tipo, tipo_nome: tC.nome, cor: tC.cor, taxa: taxaDe(evC, cc) };
      if (cc.evento_id !== ev.id) return json({ resultado: "outro_evento", mensagem: "Este ingresso é do " + evC.nome + ", não deste evento." });
      if (cc.luau_id !== ed.id) {
        const { data: outro } = await db.from("lu_luaus").select("data").eq("id", cc.luau_id).maybeSingle();
        return json({ resultado: "outro_luau", mensagem: "Este ingresso é de " + (outro ? fmtData((outro as { data: string }).data) : "outra data") + ".", ...dados });
      }
      if (cc.status === "presente") return json({ resultado: "ja_entrou", mensagem: "Já entrou às " + horaBahia(cc.liberado_em!) + ".", liberado_em: cc.liberado_em, ...dados });
      if (cc.status !== "aguardando") return json({ resultado: "cancelado", mensagem: cc.status === "removido" ? "Cortesia inativada: não vale mais." : "Cortesia não vale mais (" + cc.status + ").", ...dados });
      if (BLOQ) return json({ erro: BLOQ }, 400);
      const semTaxa = dados.taxa > 0 && !cobraAgora(ev, tC, ed.data);
      if (dados.taxa > 0 && !semTaxa) {
        await log(ev, quem.codigo, "qr_lido", { cadastro_id: cc.id, tipo: cc.tipo });
        return json({ resultado: "pagamento", mensagem: "Receber R$ " + dados.taxa + " (" + tC.nome + ").", ...dados });
      }
      const { data: feito } = await db.from("lu_cadastros").update({ status: "presente", liberado_em: agora, liberado_por: quem.codigo, taxa_recebida: false, desfeito_em: null, desfeito_por: null }).eq("id", cc.id).eq("status", "aguardando").select("id");
      if (!feito || !feito.length) return json({ resultado: "ja_entrou", mensagem: "Acabou de ser liberado em outro aparelho.", ...dados });
      await log(ev, quem.codigo, "liberar", { cadastro_id: cc.id, tipo: cc.tipo, taxa_recebida: false, via: "qr", sem_taxa: semTaxa });
      return json({ resultado: "liberado", mensagem: semTaxa ? "Liberado sem cobrança (passou do horário)." : "Liberado.", sem_taxa: semTaxa, liberado_em: agora, ...dados, taxa: semTaxa ? 0 : dados.taxa });
    }
    // Inativar quem ainda não entrou: sai da lista da portaria; a diretoria vê no painel (status Removido) e no registro
    if (p === "/api/portaria/inativar" && req.method === "POST") {
      if (!podeInativar(quem)) return json({ erro: "Você não pode inativar nomes da lista." }, 403);
      if (!uuidOk(body.cadastro_id)) return json({ erro: "Cadastro não informado." }, 400);
      const motivo = limpa(body.motivo, 200) || null;
      const { data } = await db.from("lu_cadastros").update({ status: "removido", desfeito_em: agora, desfeito_por: quem.codigo }).eq("id", String(body.cadastro_id)).eq("luau_id", ed.id).eq("status", "aguardando").select("id,pessoa_id,tipo");
      if (!data || !data.length) return json({ erro: "Só dá para inativar quem ainda não entrou." }, 400);
      const { data: pp } = await db.from("lu_pessoas").select("nome").eq("id", data[0].pessoa_id).maybeSingle();
      await log(ev, quem.codigo, "inativar", { cadastro_id: data[0].id, nome: pp ? (pp as { nome: string }).nome : "", tipo: tipoDe(ev, data[0].tipo).nome, motivo });
      return json({ ok: true });
    }
    if (p === "/api/portaria/desfazer" && req.method === "POST") {
      if (!uuidOk(body.cadastro_id)) return json({ erro: "Cadastro não informado." }, 400);
      const { data } = await db.from("lu_cadastros").update({ status: "aguardando", taxa_recebida: false, desfeito_em: agora, desfeito_por: quem.codigo }).eq("id", String(body.cadastro_id)).eq("luau_id", ed.id).eq("status", "presente").select("id");
      if (!data || !data.length) return json({ erro: "Nada para desfazer." }, 400);
      await log(ev, quem.codigo, "desfazer", { cadastro_id: body.cadastro_id });
      return json({ ok: true });
    }

    // ------------------------------------------------------- diretoria (casa) ---
    if (p.startsWith("/api/casa/")) {
      if (!quem.casa) return json({ erro: "Só a diretoria pode fazer isso." }, 403);
      if (p === "/api/casa/eventos" && req.method === "GET") {
        const [lista, ls] = await Promise.all([eventos(true), logins(true)]);
        return json({
          eventos: lista.map((e) => ({ ...e, info: evInfo(e, edicaoAtual(e)) })),
          logins: ls.map((l) => ({ id: l.id, nome: l.nome, casa: l.casa, tem_pin: !!l.pin_hash, usado_por: lista.flatMap((e) => e.usuarios.filter((u) => u.login_id === l.id).map((u) => e.nome + " · " + u.nome)) })),
        });
      }
      if (p === "/api/casa/eventos" && req.method === "POST") {
        const lista = await eventos(true);
        const atual = body.slug ? lista.find((e) => e.slug === body.slug) || null : null;
        if (body.slug && !atual) return json({ erro: "Evento não encontrado." }, 404);
        const v = await validarEvento(body, atual);
        if (v.erro) return json({ erro: v.erro }, 400);
        if (v.pins!.length) {
          const erroCompras = await pinCompras(body.admin_pin);
          if (erroCompras) return json({ erro: erroCompras + " (necessário para criar PIN)" }, 401);
        }
        const linha = v.linha! as Record<string, any>;
        // PINs novos: 1) confere tudo antes de gravar (inclusive dois usuários com o mesmo PIN no mesmo pedido)
        const todosLogins = await logins(true);
        const planos: { u: Usuario; pin: string; login: Login | null }[] = [];
        const vistos = new Map<string, string>();
        for (const { codigo, pin } of v.pins!) {
          const u = (linha.usuarios as Usuario[]).find((x) => x.codigo === codigo)!;
          if (vistos.has(pin)) return json({ erro: "O PIN escolhido para " + u.nome + " é o mesmo de " + vistos.get(pin) + ". Cada usuário precisa de um PIN diferente." }, 400);
          vistos.set(pin, u.nome);
          const compartilhado = u.login_id && lista.some((e) => e.usuarios.some((x) => x.login_id === u.login_id && !(atual && e.id === atual.id && x.codigo === codigo)));
          const login = u.login_id && !compartilhado ? todosLogins.find((l) => l.id === u.login_id) || null : null;
          const dono = await pinEmUso(pin, login ? login.id : null);
          if (dono) return json({ erro: "O PIN escolhido para " + u.nome + " já é o de " + dono + ". Escolha outro." }, 400);
          planos.push({ u, pin, login });
        }
        // 2) grava os logins (login próprio novo, ou atualiza o do usuário se não for compartilhado)
        const criados: string[] = [];
        const antigos: { id: string; pin_hash: string | null }[] = [];
        for (const pl of planos) {
          let login = pl.login;
          if (!login) {
            const { data: novo } = await db.from("ct_logins").insert({ nome: pl.u.nome + " (" + linha.nome + ")", prefixo: "toa:" + gerarToken(10) + ":" }).select("*").single();
            login = novo as Login;
            criados.push(login.id);
          } else antigos.push({ id: login.id, pin_hash: login.pin_hash });
          await db.from("ct_logins").update({ pin_hash: await sha256(login.prefixo + pl.pin) }).eq("id", login.id);
          pl.u.login_id = login.id;
        }
        // 3) se o evento não salvar, desfaz os logins (para não sobrar PIN "fantasma")
        const desfazer = async () => {
          if (criados.length) await db.from("ct_logins").delete().in("id", criados);
          for (const a of antigos) await db.from("ct_logins").update({ pin_hash: a.pin_hash }).eq("id", a.id);
          limparCache();
        };
        let salvo: Evento;
        if (atual) {
          const { data, error } = await db.from("ct_eventos").update(linha).eq("id", atual.id).select("*").single();
          if (error || !data) { await desfazer(); return json({ erro: "Não consegui salvar o evento." }, 500); }
          salvo = data as Evento;
          await log(salvo, quem.codigo, "editar_evento", { evento: salvo.nome });
        } else {
          let slug = slugify(String(linha.nome)) || "evento";
          while (lista.some((e) => e.slug === slug)) slug = slug.slice(0, 26) + "-" + gerarToken(3).toLowerCase();
          const { data, error } = await db.from("ct_eventos").insert({ ...linha, slug, qr_prefixo: "TOA", ordem: lista.length + 1 }).select("*").single();
          if (error || !data) { await desfazer(); return json({ erro: "Não consegui criar o evento." }, 500); }
          salvo = data as Evento;
          await log(salvo, quem.codigo, "criar_evento", { evento: salvo.nome });
        }
        limparCache();
        return json({ ok: true, slug: salvo.slug });
      }
      return json({ erro: "Rota não encontrada." }, 404);
    }

    // ---------------------------------------------------- administração do evento ---
    if (!quem.admin) return json({ erro: "Só quem administra o evento pode fazer isso." }, 403);

    if (p === "/api/painel" && req.method === "GET") {
      const [edicoes, cads, links, logs] = await Promise.all([
        db.from("lu_luaus").select("*").eq("evento_id", ev.id).order("data", { ascending: false }).limit(60),
        quem.casa ? db.from("lu_cadastros").select("*").order("criado_em", { ascending: false }) : db.from("lu_cadastros").select("*").eq("evento_id", ev.id).order("criado_em", { ascending: false }),
        db.from("lu_links").select("*").eq("evento_id", ev.id).order("criado_em", { ascending: false }).limit(500),
        db.from("lu_log").select("*").eq("evento_id", ev.id).order("quando", { ascending: false }).limit(300),
      ]);
      const todosEv = await eventos();
      const listaEd = (edicoes.data || []) as Edicao[];
      const edPorId = new Map<string, Edicao>();
      for (const l of listaEd) edPorId.set(l.id, l);
      const todosCads = (cads.data || []) as Cadastro[];
      // Datas de cadastros de outros eventos (histórico da diretoria)
      const faltam = Array.from(new Set(todosCads.map((c) => c.luau_id).filter((id) => !edPorId.has(id))));
      if (faltam.length) { const { data: outras } = await db.from("lu_luaus").select("*").in("id", faltam); for (const l of (outras || []) as Edicao[]) edPorId.set(l.id, l); }
      const pessoaIds = Array.from(new Set(todosCads.map((c) => c.pessoa_id)));
      const { data: pes } = quem.casa ? await db.from("lu_pessoas").select("*").order("nome") : pessoaIds.length ? await db.from("lu_pessoas").select("*").in("id", pessoaIds).order("nome") : { data: [] };
      const porPessoa = new Map<string, Cadastro[]>();
      for (const c of todosCads) { if (!porPessoa.has(c.pessoa_id)) porPessoa.set(c.pessoa_id, []); porPessoa.get(c.pessoa_id)!.push(c); }
      const ultimas8 = new Set(listaEd.slice(0, 8).map((l) => l.id));
      const alertaveis = ev.usuarios.flatMap((u) => (u.abas || []).filter((a) => a.alerta).map((a) => ({ origem: u.codigo, tipo: a.tipo, nome: u.nome })));
      const base = ((pes || []) as Pessoa[]).map((pp) => {
        const meus = (porPessoa.get(pp.id) || []).filter((c) => c.status !== "removido");
        const hist = meus.map((c) => {
          const e = todosEv.find((x) => x.id === c.evento_id) || ev;
          return { id: c.id, evento: e.nome, luau: edPorId.get(c.luau_id)?.data || null, origem: c.origem, origem_nome: nomeDe(e, c.origem), tipo: c.tipo, tipo_nome: tipoDe(e, c.tipo).nome, cor: tipoDe(e, c.tipo).cor, status: c.status, observacao: c.observacao, telefone_divergente: c.telefone_divergente, liberado_em: c.liberado_em, liberado_por: c.liberado_por, liberado_por_nome: nomeDe(e, c.liberado_por), taxa: taxaDe(e, c), taxa_recebida: c.taxa_recebida };
        });
        // Alerta: 2+ cortesias da mesma fonte (abas marcadas com alerta) nas últimas 8 edições deste evento
        const contagem = new Map<string, number>();
        for (const c of meus) if (c.evento_id === ev.id && ultimas8.has(c.luau_id)) {
          const a = alertaveis.find((x) => x.origem === c.origem && x.tipo === c.tipo);
          if (a) contagem.set(a.nome, (contagem.get(a.nome) || 0) + 1);
        }
        const alertas = Array.from(contagem.entries()).filter(([, n]) => n >= 2).map(([nome, n]) => nome + " " + n + "× em 8 datas");
        const noEvento = meus.filter((c) => c.evento_id === ev.id);
        return {
          id: pp.id, nome: pp.nome, telefone: pp.telefone, nascimento: pp.nascimento, cpf: pp.cpf, rg: pp.rg, documento: docDe(pp), criado_em: pp.criado_em,
          status: meus.some((c) => c.luau_id === ed.id) ? "ativo" : "inativo",
          historico: hist, total: hist.length, presencas: hist.filter((h) => h.status === "presente").length, faltas: hist.filter((h) => h.status === "nao_compareceu").length,
          no_evento: noEvento.length, alerta: alertas.length ? alertas.join(" · ") : null,
        };
      });
      const listaAtual = await listaDe(ev, ed, true);
      const edicoesSaida = listaEd.map((l) => {
        const cs = todosCads.filter((c) => c.luau_id === l.id && c.status !== "removido");
        const pres = cs.filter((c) => c.status === "presente");
        const por_tipo: Record<string, number> = {}, por_origem: Record<string, number> = {};
        for (const c of pres) por_tipo[c.tipo] = (por_tipo[c.tipo] || 0) + 1;
        for (const c of cs) por_origem[c.origem] = (por_origem[c.origem] || 0) + 1;
        return { id: l.id, data: l.data, status: l.status, fechado_em: l.fechado_em, total: cs.length, presentes: pres.length, nao_compareceu: cs.filter((c) => c.status === "nao_compareceu").length, por_tipo, por_origem, taxa_recebida: pres.filter((c) => c.taxa_recebida).reduce((s, c) => s + taxaDe(ev, c), 0) };
      });
      return json({
        evento: info(), bloqueio: BLOQ, casa: quem.casa, eu: { codigo: quem.codigo, nome: quem.nome },
        luau: ed.data, luau_fmt: fmtData(ed.data), luau_status: ed.status,
        cotas: ev.usuarios.flatMap((u) => (u.abas || []).filter((a) => a.cota !== null).map((a) => ({ usuario: u.nome, aba: a.rotulo, cota: a.cota, usados: ((links.data || []) as Link[]).filter((l) => l.luau_id === ed.id && l.origem === u.codigo && l.aba === a.id && !l.cancelado_em).length }))),
        lista: listaAtual, resumo: resumoLista(ev, listaAtual), luaus: edicoesSaida, pessoas: base,
        links: ((links.data || []) as Link[]).map((l) => linkSaida(l, ev, edPorId.get(l.luau_id)?.data || ed.data)),
        log: ((logs.data || []) as { perfil: string }[]).map((l) => ({ ...l, quem_nome: nomeDe(ev, l.perfil) })),
      });
    }

    // Lista de uma data antiga (exportação)
    mm = p.match(/^\/api\/luaus\/([0-9a-f-]{36})$/);
    if (mm && req.method === "GET") {
      const { data: l } = await db.from("lu_luaus").select("*").eq("id", mm[1]).eq("evento_id", ev.id).maybeSingle();
      if (!l) return json({ erro: "Data não encontrada." }, 404);
      const lista = await listaDe(ev, l as Edicao, true);
      return json({ luau: (l as Edicao).data, status: (l as Edicao).status, resumo: resumoLista(ev, lista), lista });
    }

    // Link do administrativo: qualquer tipo, sem cota, pede observação
    if (p === "/api/admin/enviar" && req.method === "POST") {
      if (BLOQ) return json({ erro: BLOQ }, 400);
      const tipo = String(body.tipo || "");
      if (!ev.tipos.some((t) => t.codigo === tipo)) return json({ erro: "Escolha o tipo de cortesia." }, 400);
      const { telefone, erro } = lerTelefone(body);
      if (erro) return json({ erro }, 400);
      const l = await gerarLink(ev, ed, quem.codigo, null, tipo, telefone, quem.codigo, limpa(body.nota, 80) || null, !!body.qr);
      if (!l) return json({ erro: "Não consegui gerar o link." }, 500);
      await log(ev, quem.codigo, "link_admin", { link_id: l.id, telefone, tipo: tipoDe(ev, tipo).nome, nota: l.nota, via_qr: !!body.qr });
      return json({ ok: true, link: linkSaida(l, ev, ed.data) });
    }

    // Cadastro manual (com motivo obrigatório; fica no registro)
    if (p === "/api/admin/cadastro" && req.method === "POST") {
      if (BLOQ) return json({ erro: BLOQ }, 400);
      const doc = normDoc(body.documento);
      if (!doc) return json({ erro: "Documento inválido. Digite o CPF (11 números) ou o RG." }, 400);
      const nome = limpa(body.nome);
      if (nome.length < 3) return json({ erro: "Escreva o nome completo." }, 400);
      const telefone = normTel(body.telefone);
      if (!telefone) return json({ erro: ERRO_TEL }, 400);
      const nascimento = String(body.nascimento || "");
      if (!dataOk(nascimento)) return json({ erro: "Data de nascimento inválida." }, 400);
      const tipo = String(body.tipo || "");
      if (!ev.tipos.some((t) => t.codigo === tipo)) return json({ erro: "Escolha o tipo de cortesia." }, 400);
      const motivo = limpa(body.motivo, 200);
      if (motivo.length < 5) return json({ erro: "Escreva o motivo do cadastro manual." }, 400);
      let pes = ((await pessoaPorDoc(doc)).data as Pessoa | null) || null;
      const dados = { nome, nome_busca: normBusca(nome), telefone, nascimento, status: "ativo", atualizado_em: agora, ...doc };
      if (pes) pes = (await db.from("lu_pessoas").update(dados).eq("id", pes.id).select("*").single()).data as Pessoa;
      else {
        const { data: ins, error } = await db.from("lu_pessoas").insert(dados).select("*").single();
        if (error || !ins) return json({ erro: "Não consegui salvar a pessoa." }, 500);
        pes = ins as Pessoa;
      }
      const { data: ja } = await db.from("lu_cadastros").select("id,status").eq("luau_id", ed.id).eq("pessoa_id", pes.id).maybeSingle();
      if (ja && ja.status !== "removido") return json({ erro: nome + " já está na lista desta data." }, 400);
      const dadosCad = { luau_id: ed.id, evento_id: ev.id, pessoa_id: pes.id, link_id: null, origem: quem.codigo, tipo, observacao: motivo, telefone_informado: telefone, telefone_divergente: false, status: "aguardando", liberado_em: null, liberado_por: null, taxa_recebida: false, desfeito_em: null, desfeito_por: null, criado_em: agora, taxa_valor: tipoDe(ev, tipo).taxa, entrada_token: novoCodigoEntrada() };
      const { data: cad, error } = ja ? await db.from("lu_cadastros").update(dadosCad).eq("id", ja.id).select("id").single() : await db.from("lu_cadastros").insert(dadosCad).select("id").single();
      if (error || !cad) return json({ erro: "Não consegui colocar na lista." }, 500);
      await log(ev, quem.codigo, "cadastro_manual", { cadastro_id: cad.id, nome, tipo: tipoDe(ev, tipo).nome, motivo });
      return json({ ok: true, id: cad.id });
    }

    // Tirar alguém da lista (não apaga: status "removido" + registro)
    mm = p.match(/^\/api\/admin\/cadastros\/([0-9a-f-]{36})\/remover$/);
    if (mm && req.method === "POST") {
      const motivo = limpa(body.motivo, 200);
      if (motivo.length < 5) return json({ erro: "Escreva o motivo." }, 400);
      const { data } = await db.from("lu_cadastros").update({ status: "removido", desfeito_em: agora, desfeito_por: quem.codigo }).eq("id", mm[1]).eq("evento_id", ev.id).in("status", ["aguardando", "presente"]).select("id");
      if (!data || !data.length) return json({ erro: "Cadastro não encontrado ou já fechado." }, 400);
      await log(ev, quem.codigo, "remover_da_lista", { cadastro_id: mm[1], motivo });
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
      if (!quem.casa) {
        const { data: tem } = await db.from("lu_cadastros").select("id").eq("pessoa_id", mm[1]).eq("evento_id", ev.id).limit(1);
        if (!tem || !tem.length) return json({ erro: "Pessoa não encontrada neste evento." }, 403);
      }
      const { data, error } = await db.from("lu_pessoas").update({ nome, nome_busca: normBusca(nome), telefone, nascimento, atualizado_em: agora }).eq("id", mm[1]).select("id");
      if (error || !data || !data.length) return json({ erro: "Pessoa não encontrada." }, 400);
      await log(ev, quem.codigo, "editar_pessoa", { pessoa_id: mm[1], nome, telefone });
      return json({ ok: true });
    }

    // Encerrar a data atual na mão (antes do horário) — a próxima abre depois do horário normal de encerramento
    if (p === "/api/admin/fechar" && req.method === "POST") {
      if (ed.status !== "aberto") return json({ erro: "Esta data já está fechada." }, 400);
      await fecharEdicao(ev, ed, quem.codigo);
      return json({ ok: true });
    }

    return json({ erro: "Rota não encontrada." }, 404);
  } catch (e) {
    return json({ erro: "Erro interno: " + String(e) }, 500);
  }
});
