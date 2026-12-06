// Cortesias do Luau — comum às páginas: API, PIN, máscaras, utilidades
const API = "https://wughmiprdbycsmkjsslj.supabase.co/functions/v1/luau/api";
const NOMES_PERFIL = { palco: "Palco", hugo: "Coordenador Comercial", portaria: "Portaria", admin: "Administrativo" };
const TIPO_NOME = { premium: "Vip Premium", normal: "Taxa de serviço" };
const STATUS_NOME = { aguardando: "Aguardando", presente: "Entrou", nao_compareceu: "Não compareceu", removido: "Removido", enviado: "Enviado", usado: "Usado", expirado: "Vencido", ativo: "Ativo", inativo: "Inativo" };
const ORIGEM_NOME = { palco: "Palco", hugo: "Coord. Comercial", admin: "Administrativo" };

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
let PERFIL = null, PIN = null;
async function api(rota, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (PERFIL && PIN) { headers["x-perfil"] = PERFIL; headers["x-pin"] = PIN; }
  const r = await fetch(API + rota, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  let dados = null;
  try { dados = await r.json(); } catch { dados = { erro: "Resposta inválida do servidor." }; }
  if (!r.ok) { const e = new Error(dados.erro || "Erro " + r.status); e.status = r.status; e.dados = dados; throw e; }
  return dados;
}

// --- PIN: tela de entrada de cada perfil. O PIN fica salvo no aparelho depois do primeiro acesso. ---
// usar(perfil, aoEntrar): mostra a tela de PIN até conseguir carregar; o admin também pode entrar em qualquer tela.
function telaPin(perfil, aoEntrar, opcoes = {}) {
  const nomes = perfil === "admin" ? ["admin"] : [perfil, "admin"];
  const guardado = nomes.map((n) => ({ perfil: n, pin: localStorage.getItem("lu_pin_" + n) })).find((x) => x.pin);
  const el = document.createElement("div");
  el.className = "pin-tela";
  el.innerHTML = `
    <div class="cartao">
      <h2>${esc(opcoes.titulo || NOMES_PERFIL[perfil])}</h2>
      <p class="pequeno">${esc(opcoes.texto || "Digite o PIN do " + NOMES_PERFIL[perfil] + (perfil !== "admin" ? " (o PIN administrativo também entra)." : "."))}</p>
      <label>PIN</label>
      <input id="pinCampo" type="password" inputmode="numeric" autocomplete="off" placeholder="••••">
      <div id="pinErro" class="aviso erro oculto"></div>
      <button class="botao largo" id="pinEntrar" style="margin-top:12px">Entrar</button>
      <p class="centro pequeno" style="margin-top:14px"><a href="#" id="pinCriar">Criar ou trocar o PIN</a> · <a href="index.html">voltar</a></p>
    </div>
    <div class="cartao oculto" id="pinCriarBox">
      <h3>Criar ou trocar o PIN</h3>
      <p class="pequeno">Precisa do PIN do setor de compras (o mesmo das cotações).</p>
      <label>Perfil</label>
      <select id="pcPerfil">${Object.keys(NOMES_PERFIL).map((k) => `<option value="${k}" ${k === perfil ? "selected" : ""}>${NOMES_PERFIL[k]}</option>`).join("")}</select>
      <label>PIN do setor de compras</label>
      <input id="pcAdmin" type="password" inputmode="numeric" autocomplete="off">
      <label>Novo PIN (4 a 8 números)</label>
      <input id="pcNovo" type="password" inputmode="numeric" autocomplete="off">
      <div id="pcErro" class="aviso erro oculto"></div>
      <button class="botao largo amarelo" id="pcSalvar" style="margin-top:12px">Salvar PIN</button>
    </div>`;
  const main = $("main");
  main.innerHTML = "";
  main.appendChild(el);
  const campo = $("#pinCampo"), erroEl = $("#pinErro");
  const tentar = async (candidatos) => {
    for (const c of candidatos) {
      PERFIL = c.perfil; PIN = c.pin;
      try {
        await aoEntrar();
        localStorage.setItem("lu_pin_" + c.perfil, c.pin);
        return true;
      } catch (e) {
        if (e.status !== 401 && e.status !== 403) { erroEl.textContent = e.message; erroEl.classList.remove("oculto"); return false; }
      }
    }
    PERFIL = null; PIN = null;
    return false;
  };
  $("#pinEntrar").onclick = async () => {
    const pin = campo.value.trim();
    if (!pin) return;
    erroEl.classList.add("oculto");
    $("#pinEntrar").disabled = true;
    const ok = await tentar(nomes.map((n) => ({ perfil: n, pin })));
    $("#pinEntrar").disabled = false;
    if (!ok && erroEl.classList.contains("oculto")) { erroEl.textContent = "PIN inválido."; erroEl.classList.remove("oculto"); }
  };
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#pinEntrar").click(); });
  $("#pinCriar").onclick = (e) => { e.preventDefault(); $("#pinCriarBox").classList.toggle("oculto"); };
  $("#pcSalvar").onclick = async () => {
    const erro = $("#pcErro"); erro.classList.add("oculto");
    try {
      await api("/pin", { method: "POST", body: { perfil: $("#pcPerfil").value, admin_pin: $("#pcAdmin").value, pin: $("#pcNovo").value } });
      toast("PIN salvo. Agora é só entrar.");
      $("#pinCriarBox").classList.add("oculto");
      campo.value = $("#pcNovo").value; $("#pcNovo").value = ""; $("#pcAdmin").value = "";
    } catch (e) { erro.textContent = e.message; erro.classList.remove("oculto"); }
  };
  if (guardado) tentar([guardado]).then((ok) => { if (!ok) campo.focus(); });
  else campo.focus();
}
function sair() { for (const k of Object.keys(NOMES_PERFIL)) localStorage.removeItem("lu_pin_" + k); location.reload(); }

// Mensagem do WhatsApp com o link do cadastro (a página monta o link a partir do próprio endereço)
function linkCadastro(token) { return new URL("cadastro.html?c=" + token, location.href).toString(); }
function mensagemWhats(link) {
  const url = linkCadastro(link.token);
  const data = fmtData(link.luau);
  const premium = link.tipo === "premium";
  const beneficio = premium
    ? "entrada 100% gratuita"
    : "entrada pagando só R$ " + link.taxa + " de *taxa de serviço* (na portaria)";
  // Palco: Vip Premium = sorteio; Taxa de serviço = colaborador do palco
  const origem = link.origem === "palco"
    ? (premium ? "Você foi sorteado(a) no palco e ganhou uma cortesia *Vip Premium*" : "Você ganhou uma cortesia de colaborador do palco")
    : (premium ? "Você ganhou uma cortesia *Vip Premium*" : "Você ganhou uma cortesia");
  return `${origem} para o Luau Tôa Tôa de sexta-feira, ${data} — ${beneficio}.\n\nFaça seu cadastro neste link (vale uma vez só):\n${url}\n\nO link vence no sábado. Na portaria, apresente o documento que você usar no cadastro.`;
}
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
    <h3>${esc(opcoes.titulo || "Cortesia " + (link.tipo_nome || TIPO_NOME[link.tipo]))}</h3>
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
  t.innerHTML = `<div class="marca">Tôa Tôa<small>Cortesias do Luau</small></div><div class="sub"><div><b>${esc(titulo)}</b></div><div id="topoSub">${esc(sub || "")}</div></div>`;
}
