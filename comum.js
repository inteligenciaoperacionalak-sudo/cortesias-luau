// Cortesias Tôa Tôa — comum às páginas: API, evento, PIN, máscaras, utilidades
const API = "https://wughmiprdbycsmkjsslj.supabase.co/functions/v1/luau/api";
const STATUS_NOME = { aguardando: "Aguardando", presente: "Entrou", nao_compareceu: "Não compareceu", removido: "Removido", enviado: "Enviado", usado: "Usado", expirado: "Vencido", cancelado: "Excluído", ativo: "Ativo", inativo: "Inativo" };
// Selo colorido de um tipo de cortesia (a cor vem da configuração do evento)
const seloTipo = (o) => `<span class="selo cor-${esc(o.cor || "areia")}">${esc(o.tipo_nome || o.nome || "")}</span>`;
const PARAMS = new URLSearchParams(location.search);
// Evento da tela: ?e=slug (guardado no aparelho); padrão: Luau
const EVENTO = (() => { const e = PARAMS.get("e") || localStorage.getItem("ct_evento") || "luau"; localStorage.setItem("ct_evento", e); return e; })();

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toast(msg, erro = false) {
  const t = document.createElement("div");
  t.className = "toast" + (erro ? " erro" : "");
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), erro ? 4500 : 2600);
}

// --- formatos ---
function fmtTel(d) {
  d = String(d || "").replace(/\D/g, "");
  if (d.length === 11) return "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + "-" + d.slice(7);
  if (d.length === 10) return "(" + d.slice(0, 2) + ") " + d.slice(2, 6) + "-" + d.slice(6);
  return d;
}
function fmtDoc(doc) {
  if (!doc) return "";
  if (doc.tipo === "CPF") { const d = doc.numero; return d.slice(0, 3) + "." + d.slice(3, 6) + "." + d.slice(6, 9) + "-" + d.slice(9); }
  return doc.numero;
}
function fmtData(iso) { return iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : ""; }
function fmtHora(iso) { return iso ? new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Bahia", hour: "2-digit", minute: "2-digit" }) : ""; }
function fmtDataHora(iso) { return iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""; }
function fmtDataHoraCompleta(iso) { return iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; }
function diaSemana(iso) { return new Date(iso + "T12:00:00-03:00").toLocaleDateString("pt-BR", { weekday: "long" }); }
function idade(nasc) { if (!nasc) return ""; const n = new Date(nasc + "T12:00:00-03:00"), h = new Date(); let a = h.getFullYear() - n.getFullYear(); if (h < new Date(h.getFullYear(), n.getMonth(), n.getDate())) a--; return a; }
const moeda = (v) => "R$ " + Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
function normBusca(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase(); }

// Máscara de telefone enquanto digita
function mascaraTel(input) {
  input.addEventListener("input", () => {
    let d = input.value.replace(/\D/g, "").slice(0, 11);
    if (d.length > 6) input.value = "(" + d.slice(0, 2) + ") " + d.slice(2, d.length > 10 ? 7 : 6) + "-" + d.slice(d.length > 10 ? 7 : 6);
    else if (d.length > 2) input.value = "(" + d.slice(0, 2) + ") " + d.slice(2);
    else input.value = d;
  });
}
// Máscara de CPF quando são só números; RG fica livre
function mascaraDoc(input) {
  input.addEventListener("input", () => {
    const v = input.value;
    if (/^[\d.\-\s]*$/.test(v)) {
      const d = v.replace(/\D/g, "").slice(0, 11);
      if (d.length > 9) input.value = d.slice(0, 3) + "." + d.slice(3, 6) + "." + d.slice(6, 9) + "-" + d.slice(9);
      else if (d.length > 6) input.value = d.slice(0, 3) + "." + d.slice(3, 6) + "." + d.slice(6);
      else if (d.length > 3) input.value = d.slice(0, 3) + "." + d.slice(3);
      else input.value = d;
    } else input.value = v.toUpperCase().replace(/[^A-Z0-9.\-\s]/g, "").slice(0, 18);
  });
}

// --- API ---
let USUARIO = null, PIN = null;
async function api(rota, opts = {}) {
  const headers = { "Content-Type": "application/json", "x-evento": opts.evento || EVENTO, ...(opts.headers || {}) };
  if (USUARIO && PIN) { headers["x-usuario"] = USUARIO; headers["x-pin"] = PIN; }
  // Diretoria abrindo a tela de um usuário (ex.: Palco): age como ele, com as abas e cotas dele
  if (USUARIO === "casa" && PARAMS.get("u") && PARAMS.get("u") !== "casa") headers["x-como"] = PARAMS.get("u");
  const r = await fetch(API + rota, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  let dados = null;
  try { dados = await r.json(); } catch { dados = { erro: "Resposta inválida do servidor." }; }
  if (!r.ok) { const e = new Error(dados.erro || "Erro " + r.status); e.status = r.status; e.dados = dados; throw e; }
  return dados;
}
// Lista pública de eventos/usuários (guardada por 1 min para as telas abrirem rápido)
async function eventosPublicos() {
  const c = JSON.parse(sessionStorage.getItem("ct_eventos") || "null");
  if (c && Date.now() - c.em < 60e3) return c.d;
  const d = await api("/eventos");
  sessionStorage.setItem("ct_eventos", JSON.stringify({ em: Date.now(), d }));
  return d;
}
// PIN salvo no aparelho por login (um PIN ligado a vários eventos entra em todos). Aceita também o PIN salvo pelo sistema antigo do Luau.
const chavePin = (login) => "ct_pin_" + login;
function pinSalvo(ev, codigo, casaLogin) {
  const login = codigo === "casa" ? casaLogin : (ev && ev.usuarios.find((u) => u.codigo === codigo) || {}).login;
  if (login && localStorage.getItem(chavePin(login))) return localStorage.getItem(chavePin(login));
  if ((!ev || ev.slug === "luau") && codigo !== "casa") return localStorage.getItem("lu_pin_" + codigo);
  if (codigo === "casa") return localStorage.getItem("lu_pin_admin");
  return null;
}
function guardarPin(ev, codigo, casaLogin, pin) {
  const login = codigo === "casa" ? casaLogin : (ev && ev.usuarios.find((u) => u.codigo === codigo) || {}).login;
  if (login) localStorage.setItem(chavePin(login), pin);
  localStorage.setItem("ct_u_" + EVENTO, codigo);
}

// --- PIN: tela de entrada. telaPin(aoEntrar, { titulo, precisa }) ---
// Tenta o usuário da URL (?u=), o último usado neste aparelho e a diretoria. Sem PIN salvo, pede o PIN e descobre de quem é.
// precisa(eu) → texto de erro se este usuário não pode usar a tela (ex.: portaria sem permissão).
async function telaPin(aoEntrar, opcoes = {}) {
  const main = $("main");
  let pub = null;
  try { pub = await eventosPublicos(); } catch (e) { main.innerHTML = `<div class="cartao"><div class="aviso erro">${esc(e.message)}</div></div>`; return; }
  let ev = pub.eventos.find((x) => x.slug === EVENTO);
  const pedido = PARAMS.get("u");
  const todos = ev ? ev.usuarios.map((u) => u.codigo) : [];
  // Todos os usuários (para a escolha do "criar PIN"); a entrada automática respeita o usuário pedido na URL
  const escolhas = [...new Set([pedido, ...todos, "casa"].filter((c) => c && (c === "casa" || todos.includes(c))))];
  const ordem = opcoes.somente || (pedido ? [pedido, "casa"] : [...new Set([localStorage.getItem("ct_u_" + EVENTO), ...todos, "casa"].filter((c) => c && (c === "casa" || todos.includes(c))))]);
  const nomeU = (c) => c === "casa" ? "Diretoria" : (ev && ev.usuarios.find((u) => u.codigo === c) || {}).nome || c;
  const tentar = async (candidatos, pin) => {
    for (const c of candidatos) {
      const p = pin || pinSalvo(ev, c, pub.casa_login);
      if (!p) continue;
      USUARIO = c; PIN = p;
      try {
        const eu = await api("/eu");
        const falta = opcoes.precisa ? opcoes.precisa(eu.usuario) : null;
        if (falta) { if (pin) { USUARIO = null; PIN = null; mostrarErro(falta); return true; } continue; }
        guardarPin(ev, c, pub.casa_login, p);
        window.EU = eu;
        await aoEntrar(eu);
        return true;
      } catch (e) { if (e.status !== 401) { mostrarErro(e.message); return true; } }
    }
    USUARIO = null; PIN = null;
    return false;
  };
  const mostrarErro = (m) => { const el = $("#pinErro"); if (el) { el.textContent = m; el.classList.remove("oculto"); } else toast(m, true); };
  // Primeiro, PIN salvo no aparelho (entra direto, sem tela)
  if (await tentar(ordem)) return;
  main.innerHTML = `
    <div class="cartao">
      <h2>${esc(opcoes.titulo || "Entrar")}</h2>
      <p class="pequeno">${esc(ev ? ev.nome : "Evento não encontrado ou inativo")}${pedido ? " · " + esc(nomeU(pedido)) : ""}. Digite o seu PIN.</p>
      <label>PIN</label>
      <input id="pinCampo" type="password" inputmode="numeric" autocomplete="off" placeholder="••••">
      <div id="pinErro" class="aviso erro oculto"></div>
      <button class="botao largo" id="pinEntrar" style="margin-top:12px">Entrar</button>
      <p class="centro pequeno" style="margin-top:14px"><a href="#" id="pinCriar">Criar ou trocar o PIN</a> · <a href="index.html">voltar</a></p>
    </div>
    <div class="cartao oculto" id="pinCriarBox">
      <h3>Criar ou trocar o PIN</h3>
      <p class="pequeno">Precisa do PIN do setor de compras (o mesmo das cotações). Se o usuário estiver ligado a outros eventos, o PIN novo vale para todos.</p>
      <label>Usuário</label>
      <select id="pcPerfil">${(opcoes.somente || escolhas).map((k) => `<option value="${esc(k)}" ${k === pedido ? "selected" : ""}>${esc(nomeU(k))}</option>`).join("")}</select>
      <label>PIN do setor de compras</label>
      <input id="pcAdmin" type="password" inputmode="numeric" autocomplete="off">
      <label>Novo PIN (4 a 8 números)</label>
      <input id="pcNovo" type="password" inputmode="numeric" autocomplete="off">
      <div id="pcErro" class="aviso erro oculto"></div>
      <button class="botao largo amarelo" id="pcSalvar" style="margin-top:12px">Salvar PIN</button>
    </div>`;
  const campo = $("#pinCampo");
  campo.focus();
  $("#pinEntrar").onclick = async () => {
    const pin = campo.value.trim();
    if (!pin) return;
    $("#pinErro").classList.add("oculto");
    $("#pinEntrar").disabled = true; $("#pinEntrar").textContent = "Conferindo…";
    const ok = await tentar(opcoes.somente || (pedido ? [pedido, "casa"] : ordem), pin);
    if ($("#pinEntrar")) { $("#pinEntrar").disabled = false; $("#pinEntrar").textContent = "Entrar"; }
    if (!ok) mostrarErro("PIN inválido.");
  };
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#pinEntrar").click(); });
  $("#pinCriar").onclick = (e) => { e.preventDefault(); $("#pinCriarBox").classList.toggle("oculto"); };
  $("#pcSalvar").onclick = async () => {
    const erro = $("#pcErro"); erro.classList.add("oculto");
    try {
      await api("/pin", { method: "POST", body: { usuario: $("#pcPerfil").value, admin_pin: $("#pcAdmin").value, pin: $("#pcNovo").value } });
      sessionStorage.removeItem("ct_eventos");
      // Atualiza a lista (o login novo passa a existir) para o PIN ficar salvo no aparelho na entrada
      try { pub = await eventosPublicos(); ev = pub.eventos.find((x) => x.slug === EVENTO); } catch (x) {}
      toast("PIN salvo. Agora é só entrar.");
      $("#pinCriarBox").classList.add("oculto");
      campo.value = $("#pcNovo").value; $("#pcNovo").value = ""; $("#pcAdmin").value = "";
    } catch (e) { erro.textContent = e.message; erro.classList.remove("oculto"); }
  };
}
// Sair: esquece os PINs deste aparelho
function sair() { Object.keys(localStorage).filter((k) => /^(ct_pin_|lu_pin_|ct_u_)/.test(k)).forEach((k) => localStorage.removeItem(k)); location.href = "index.html"; }
// Endereço de outra tela do mesmo evento
const tela = (arquivo, u) => arquivo + "?e=" + encodeURIComponent(EVENTO) + (u ? "&u=" + encodeURIComponent(u) : "");

// Mensagem do WhatsApp: o servidor manda o texto pronto com "{link}"; a página troca pelo endereço do cadastro
function linkCadastro(token) { return new URL("cadastro.html?c=" + token, location.href).toString(); }
function mensagemWhats(link) { return String(link.mensagem || "").replace("{link}", linkCadastro(link.token)); }
async function copiarTexto(texto, aviso = "Copiado.") {
  try { await navigator.clipboard.writeText(texto); toast(aviso); return true; }
  catch {
    const ta = document.createElement("textarea"); ta.value = texto; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast(aviso); return true; } catch { toast("Não consegui copiar. Selecione e copie manualmente.", true); return false; }
    finally { ta.remove(); }
  }
}
// Texto do destino de um link nas listas
function destinoLink(l) {
  if (l.telefone) return esc(fmtTel(l.telefone));
  return l.via_qr ? `<span class="pequeno">via QR Code</span>` : `<span class="pequeno">só copiado, sem número</span>`;
}

// QR Code do link de cadastro em tela cheia. A tela consulta a situação do link e avisa quando a pessoa concluir.
// opcoes: { titulo, proximo: () => Promise (gera o próximo QR), aoFechar: () => void }
function mostrarQr(link, opcoes = {}) {
  const url = linkCadastro(link.token);
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  const fundo = document.createElement("div");
  fundo.className = "modal-fundo qr-fundo";
  fundo.innerHTML = `<div class="modal qr-modal">
    <h3>${esc(opcoes.titulo || "Cortesia " + (link.aba_nome || link.tipo_nome))}</h3>
    <p class="pequeno">Peça para a pessoa apontar a câmera do celular. O QR vale para <b>um cadastro só</b>.</p>
    <div class="qr-caixa" id="qrCaixa">${svg}</div>
    <div class="qr-situacao" id="qrSituacao">Aguardando o cadastro…</div>
    <div class="linha" style="margin-top:12px" id="qrBotoes">
      <button class="botao leve" id="qrCopiar">Copiar link</button>
      <button class="botao" id="qrFechar">Fechar</button>
    </div></div>`;
  document.body.appendChild(fundo);
  let ativo = true;
  const fechar = () => { ativo = false; fundo.remove(); if (opcoes.aoFechar) opcoes.aoFechar(); };
  $("#qrFechar", fundo).onclick = fechar;
  $("#qrCopiar", fundo).onclick = () => copiarTexto(url, "Link copiado.");
  const concluido = (r) => {
    $("#qrCaixa", fundo).innerHTML = `<div class="qr-ok">✓</div>`;
    $("#qrSituacao", fundo).innerHTML = `<b>Cadastro feito${r.nome ? ": " + esc(r.nome) : ""}</b>`;
    $("#qrBotoes", fundo).innerHTML = `${opcoes.proximo ? `<button class="botao amarelo" id="qrProximo">Gerar próximo QR</button>` : ""}<button class="botao leve" id="qrFechar2">Fechar</button>`;
    $("#qrFechar2", fundo).onclick = fechar;
    if (opcoes.proximo) $("#qrProximo", fundo).onclick = async () => { ativo = false; fundo.remove(); await opcoes.proximo(); };
  };
  const consultar = async () => {
    if (!ativo) return;
    try {
      const r = await api("/situacao/" + link.token);
      if (!ativo) return;
      if (r.status === "usado") return concluido(r);
      if (r.status === "cancelado") { $("#qrSituacao", fundo).innerHTML = `<span style="color:var(--vermelho, #c0392b)">Este link foi excluído.</span>`; return; }
  if (r.status === "expirado") { $("#qrSituacao", fundo).innerHTML = `<span style="color:var(--vermelho, #c0392b)">Este QR venceu. Gere outro.</span>`; return; }
    } catch { /* sem internet: tenta de novo */ }
    setTimeout(consultar, 3000);
  };
  setTimeout(consultar, 3000);
}

function urlWhats(telefone, texto) { return "https://wa.me/55" + String(telefone).replace(/\D/g, "") + "?text=" + encodeURIComponent(texto); }

// Modal simples com formulário. campos: [{id, label, tipo, valor, opcoes, obrigatorio, placeholder}]; devolve objeto ou null
function modalForm(titulo, campos, textoBotao = "Salvar") {
  return new Promise((resolve) => {
    const fundo = document.createElement("div");
    fundo.className = "modal-fundo";
    fundo.innerHTML = `<div class="modal"><h3>${esc(titulo)}</h3>${campos.map((c) => `
      <label>${esc(c.label)}</label>
      ${c.tipo === "select" ? `<select id="mf_${c.id}">${c.opcoes.map((o) => `<option value="${esc(o.v)}" ${o.v === c.valor ? "selected" : ""}>${esc(o.n)}</option>`).join("")}</select>`
        : c.tipo === "textarea" ? `<textarea id="mf_${c.id}" placeholder="${esc(c.placeholder || "")}">${esc(c.valor || "")}</textarea>`
        : `<input id="mf_${c.id}" type="${c.tipo || "text"}" value="${esc(c.valor || "")}" placeholder="${esc(c.placeholder || "")}">`}`).join("")}
      <div class="aviso erro oculto" id="mf_erro"></div>
      <div class="linha" style="margin-top:14px"><button class="botao leve" id="mf_cancelar">Cancelar</button><button class="botao" id="mf_ok">${esc(textoBotao)}</button></div></div>`;
    document.body.appendChild(fundo);
    for (const c of campos) { if (c.mascara === "tel") mascaraTel($("#mf_" + c.id, fundo)); if (c.mascara === "doc") mascaraDoc($("#mf_" + c.id, fundo)); }
    $("#mf_cancelar", fundo).onclick = () => { fundo.remove(); resolve(null); };
    $("#mf_ok", fundo).onclick = () => {
      const out = {};
      for (const c of campos) {
        const v = $("#mf_" + c.id, fundo).value.trim();
        if (c.obrigatorio && !v) { const e = $("#mf_erro", fundo); e.textContent = "Preencha: " + c.label; e.classList.remove("oculto"); return; }
        out[c.id] = v;
      }
      fundo.remove(); resolve(out);
    };
  });
}
function confirmar(texto) { return modalForm(texto, [], "Confirmar").then((r) => !!r); }

// Cabeçalho padrão
function montarTopo(titulo, sub) {
  const t = $(".topo");
  if (!t) return;
  t.innerHTML = `<div class="marca">Tôa Tôa<small>Cortesias Tôa Tôa</small></div><div class="sub"><div><b>${esc(titulo)}</b></div><div id="topoSub">${esc(sub || "")}</div></div>`;
}

// ================================================================ ingresso ===
// O QR do ingresso leva só "<prefixo do evento>:<código>" (não é link; Luau: LUAU-TOA): só a portaria, com PIN, libera.
function linkIngresso() { return new URL("ingresso.html", location.href).toString(); }
function qrDoIngresso(g) { const q = qrcode(0, "M"); q.addData(g.qr || "LUAU-TOA:" + g.codigo); q.make(); return q; }
const COR = { marinho: "#1f2b6e", areia: "#f4e5bd", areiaClara: "#fbf5e3", amarelo: "#f1c24f", laranja: "#e8872b", texto: "#1a1f3a", suave: "#5b618a" };
const textoBeneficio = (g) => g.beneficio || (g.taxa > 0 ? "Pague R$ " + g.taxa + " na portaria" : "Entrada 100% gratuita");
const COR_TIPO = { amarelo: [COR.amarelo, COR.marinho], marinho: [COR.marinho, COR.amarelo], laranja: [COR.laranja, "#fff"], verde: ["#2f7d4f", "#fff"], vermelho: ["#c6322c", "#fff"], areia: [COR.areia, COR.marinho] };
const corTipo = (g) => COR_TIPO[g.cor] || COR_TIPO.areia;
const AVISO_VALE = "Vale só para você e só nesta data.";
const nomeArquivoIngresso = (g, ext) => "ingresso-" + (g.slug || "toa") + "-" + g.luau.slice(8, 10) + "-" + g.luau.slice(5, 7) + "-" + g.nome.split(" ")[0].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase() + "." + ext;

// HTML do ingresso na tela + botões. Depois de inserir na página, chame ligarIngresso(g).
const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function cartaoIngresso(g) {
  return `<div class="ingresso">
      <div class="ing-topo">${esc(g.evento || "Tôa Tôa")} · ${esc(g.dia || "")} ${esc(g.luau_fmt)}</div>
      <div class="ing-qr">${qrDoIngresso(g).createSvgTag({ cellSize: 8, margin: 2, scalable: true })}</div>
      <div class="ing-nome">${esc(g.nome)}</div>
      <div>${seloTipo(g)}</div>
      <div class="ing-info"><b>${esc(textoBeneficio(g))}</b></div>
      <div class="ing-info pequeno">Mostre este QR e o seu ${esc(g.documento.tipo)} na portaria. ${AVISO_VALE}</div>
      ${g.status === "presente" ? `<div class="aviso ok" style="margin:0 14px 14px">Este ingresso já foi usado: você já entrou.</div>` : ""}
    </div>
    <div class="linha ing-botoes">
      <button class="botao amarelo" id="ingGaleria">Salvar na galeria</button>
      <button class="botao" id="ingPdf">Baixar PDF</button>
      <button class="botao verde" id="ingWhats">Enviar para meu WhatsApp</button>
    </div>
    ${ehIphone() ? `<div class="aviso" style="margin-top:10px"><b>No iPhone:</b> toque em <b>Salvar na galeria</b> e depois em <b>“Salvar Imagem”</b>. O ingresso vai para o app Fotos.<br>No PDF, toque no ícone de compartilhar e em <b>“Salvar em Arquivos”</b>.</div>` : ""}
    <p class="pequeno centro" style="margin-top:10px">Perdeu o ingresso? Ele pode ser recuperado em <a href="${esc(linkIngresso())}">${esc(linkIngresso().replace(/^https?:\/\//, ""))}</a> com o documento e a data de nascimento.</p>`;
}
// telefone: o WhatsApp digitado no cadastro (abre a conversa da pessoa com ela mesma). Sem ele, pergunta o número.
function ligarIngresso(g, telefone) {
  $("#ingGaleria").onclick = () => salvarImagemIngresso(g);
  $("#ingPdf").onclick = () => baixarArquivo(pdfIngresso(g), nomeArquivoIngresso(g, "pdf"));
  const texto = "Meu ingresso do " + (g.evento || "Tôa Tôa") + " de " + (g.dia || "") + " " + g.luau_fmt + " (" + g.tipo_nome + "). Para abrir de novo, use o documento e a data de nascimento em:\n" + linkIngresso();
  $("#ingWhats").onclick = async () => {
    let tel = String(telefone || "").replace(/\D/g, "");
    if (tel.length < 10) {
      const r = await modalForm("Seu WhatsApp", [{ id: "tel", label: "Número com DDD", tipo: "tel", mascara: "tel", valor: "", placeholder: "(73) 99999-9999", obrigatorio: true }], "Abrir WhatsApp");
      if (!r) return;
      tel = String(r.tel || "").replace(/\D/g, "");
      if (tel.length < 10) return toast("Número inválido. Digite DDD + número.", true);
    }
    location.href = urlWhats(tel, texto);
  };
}

function baixarArquivo(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast("Arquivo salvo: " + nome);
}

// Quebra o texto em linhas que cabem na largura (medidor: função que devolve a largura de um texto)
function quebrarLinhas(texto, largura, medidor) {
  const palavras = String(texto).split(" "), linhas = [];
  let atual = "";
  for (const p of palavras) { const teste = atual ? atual + " " + p : p; if (medidor(teste) > largura && atual) { linhas.push(atual); atual = p; } else atual = teste; }
  if (atual) linhas.push(atual);
  return linhas;
}

// Imagem (PNG) do ingresso, para a galeria do celular
function imagemIngresso(g) {
  const W = 1080, H = 1620, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const x = cv.getContext("2d"), fonte = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
  x.fillStyle = COR.areiaClara; x.fillRect(0, 0, W, H);
  x.fillStyle = COR.marinho; x.fillRect(0, 0, W, 190);
  const faixa = ["#c6322c", COR.laranja, COR.amarelo, COR.areia]; faixa.forEach((c, i) => { x.fillStyle = c; x.fillRect(i * W / 4, 190, W / 4, 16); });
  x.textAlign = "center"; x.fillStyle = COR.amarelo; x.font = "900 62px " + fonte; x.fillText(g.evento || "Tôa Tôa", W / 2, 95);
  x.fillStyle = COR.areia; x.font = "600 40px " + fonte; x.fillText((g.dia_longo || "") + ", " + g.luau_fmt, W / 2, 155);
  // QR
  const q = qrDoIngresso(g), n = q.getModuleCount(), lado = 760, cel = Math.floor(lado / (n + 4)), tam = cel * (n + 4), x0 = (W - tam) / 2, y0 = 250;
  x.fillStyle = "#fff"; x.fillRect(x0, y0, tam, tam);
  x.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) x.fillRect(x0 + (c + 2) * cel, y0 + (r + 2) * cel, cel, cel);
  let y = y0 + tam + 90;
  x.fillStyle = COR.marinho; x.font = "900 58px " + fonte;
  for (const l of quebrarLinhas(g.nome, W - 120, (t) => x.measureText(t).width)) { x.fillText(l, W / 2, y); y += 68; }
  y += 10;
  x.font = "800 44px " + fonte; const tipoL = x.measureText(g.tipo_nome).width + 60;
  x.fillStyle = corTipo(g)[0]; x.fillRect((W - tipoL) / 2, y - 46, tipoL, 64);
  x.fillStyle = corTipo(g)[1]; x.fillText(g.tipo_nome, W / 2, y + 2);
  y += 86;
  x.fillStyle = COR.texto; x.font = "700 40px " + fonte;
  for (const l of quebrarLinhas(textoBeneficio(g), W - 120, (t) => x.measureText(t).width)) { x.fillText(l, W / 2, y); y += 52; }
  y += 14;
  x.fillStyle = COR.suave; x.font = "500 32px " + fonte;
  for (const l of quebrarLinhas("Mostre este QR e o seu " + g.documento.tipo + " na portaria. " + AVISO_VALE, W - 140, (t) => x.measureText(t).width)) { x.fillText(l, W / 2, y); y += 44; }
  return cv;
}
// iPhone: abre o compartilhar com a imagem (tem "Salvar imagem", que vai para Fotos). Android/computador: baixa o PNG (vai para a galeria/Downloads).
function salvarImagemIngresso(g) {
  imagemIngresso(g).toBlob(async (blob) => {
    const nome = nomeArquivoIngresso(g, "png");
    const arquivo = new File([blob], nome, { type: "image/png" });
    const ios = ehIphone();
    if (ios && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      try { await navigator.share({ files: [arquivo], title: "Ingresso " + (g.evento || "Tôa Tôa") }); return; } catch (e) { if (e && e.name === "AbortError") return; }
    }
    baixarArquivo(blob, nome);
  }, "image/png");
}

// PDF de uma página escrito à mão (sem biblioteca): QR em quadradinhos vetoriais + textos em Helvetica (WinAnsi, com acentos)
function pdfIngresso(g) {
  const W = 300, H = 470, M = 20;
  const win = (s) => String(s).replace(/[—–’‘“”…]/g, (c) => ({ "—": "\x97", "–": "\x96", "’": "\x92", "‘": "\x91", "“": "\x93", "”": "\x94", "…": "\x85" }[c])).replace(/[^\x00-\xff]/g, "?");
  const str = (s) => "(" + win(s).replace(/[\\()]/g, (c) => "\\" + c) + ")";
  const rgb = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
  const larg = (t, tam, negrito) => win(t).length * tam * (negrito ? 0.58 : 0.52); // aproximação da Helvetica
  const ops = [];
  const texto = (t, tam, y, negrito, cor) => { ops.push(rgb(cor) + " rg BT /" + (negrito ? "F1" : "F2") + " " + tam + " Tf " + Math.max(M, (W - larg(t, tam, negrito)) / 2).toFixed(1) + " " + y.toFixed(1) + " Td " + str(t) + " Tj ET"); };
  const linhas = (t, tam, y, negrito, cor, passo) => { for (const l of quebrarLinhas(t, W - 2 * M, (s) => larg(s, tam, negrito))) { texto(l, tam, y, negrito, cor); y -= passo; } return y; };
  ops.push(rgb(COR.areiaClara) + " rg 0 0 " + W + " " + H + " re f");
  ops.push(rgb(COR.marinho) + " rg 0 " + (H - 62) + " " + W + " 62 re f");
  ["#c6322c", COR.laranja, COR.amarelo, COR.areia].forEach((c, i) => ops.push(rgb(c) + " rg " + (i * W / 4) + " " + (H - 67) + " " + (W / 4) + " 5 re f"));
  texto(g.evento || "Tôa Tôa", 20, H - 30, true, COR.amarelo);
  texto((g.dia_longo || "") + ", " + g.luau_fmt, 12, H - 50, false, COR.areia);
  const q = qrDoIngresso(g), n = q.getModuleCount(), tam = 210, cel = tam / (n + 4), x0 = (W - tam) / 2, yTopo = H - 82;
  ops.push("1 1 1 rg " + x0.toFixed(2) + " " + (yTopo - tam).toFixed(2) + " " + tam + " " + tam + " re f 0 0 0 rg");
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ops.push((x0 + (c + 2) * cel).toFixed(2) + " " + (yTopo - (r + 3) * cel).toFixed(2) + " " + cel.toFixed(2) + " " + cel.toFixed(2) + " re");
  ops.push("f");
  let y = yTopo - tam - 26;
  y = linhas(g.nome, 17, y, true, COR.marinho, 20) - 4;
  texto(g.tipo_nome, 13, y, true, g.taxa > 0 ? COR.laranja : COR.marinho); y -= 22;
  y = linhas(textoBeneficio(g), 11, y, true, COR.texto, 14) - 6;
  linhas("Mostre este QR e o seu " + g.documento.tipo + " na portaria. " + AVISO_VALE, 9, y, false, COR.suave, 12);
  const conteudo = ops.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Length " + conteudo.length + " >>\nstream\n" + conteudo + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const pos = [];
  objs.forEach((o, i) => { pos.push(pdf.length); pdf += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = pdf.length;
  pdf += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + pos.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("");
  pdf += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 255;
  return new Blob([bytes], { type: "application/pdf" });
}

// Link fixo de uma pessoa (hugo.html, palco.html, portaria.html): mostra só os eventos em que o login dela está.
// Um evento só: entra direto, como antes. Vários: ela escolhe. Se a consulta falhar, cai no endereço de sempre.
async function escolherEvento(baseEvento, baseUsuario, titulo) {
  const ARQ = { painel: "painel.html", distribuir: "distribuir.html", portaria: "portaria.html" };
  const destino = (slug, u) => `${ARQ[u.tela] || "distribuir.html"}?e=${encodeURIComponent(slug)}&u=${encodeURIComponent(u.codigo)}`;
  const padrao = destino(baseEvento, { codigo: baseUsuario, tela: baseUsuario === "portaria" ? "portaria" : "distribuir" });
  let pub;
  try { sessionStorage.removeItem("ct_eventos"); pub = await eventosPublicos(); } catch (e) { location.replace(padrao); return; }
  const base = pub.eventos.find((ev) => ev.slug === baseEvento);
  const bu = base && base.usuarios.find((u) => u.codigo === baseUsuario);
  const logins = new Set(bu && bu.login ? [bu.login] : pub.eventos.flatMap((ev) => ev.usuarios.filter((u) => u.codigo === baseUsuario && u.login).map((u) => u.login)));
  const meus = [];
  for (const ev of pub.eventos) {
    const u = ev.usuarios.find((x) => (x.login && logins.has(x.login)) || (!x.login && ev.slug === baseEvento && x.codigo === baseUsuario));
    if (u) meus.push({ ev, u });
  }
  if (meus.length <= 1) { location.replace(meus.length ? destino(meus[0].ev.slug, meus[0].u) : padrao); return; }
  meus.sort((a, b) => (b.ev.acontecendo ? 1 : 0) - (a.ev.acontecendo ? 1 : 0) || String(a.ev.edicao).localeCompare(String(b.ev.edicao)));
  montarTopo(titulo || "Cortesias", "Escolha o evento");
  $("main").innerHTML = meus.map(({ ev, u }) => `
    <a class="evento-cartao" style="display:block;text-decoration:none;color:inherit" href="${destino(ev.slug, u)}">
      <h3>${esc(ev.nome)} ${ev.acontecendo ? `<span class="selo acontecendo">Acontecendo</span>` : ""}</h3>
      <div class="pequeno"><b>${esc(ev.dia_longo)}, ${esc(ev.edicao_fmt)}</b> às ${esc(ev.inicio)}</div>
      <div class="usuarios"><span class="botao">Entrar</span></div>
    </a>`).join("");
}