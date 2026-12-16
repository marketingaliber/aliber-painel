/* ======================================================================
   Aliber Painel — painel ONLINE (GitHub Pages + Supabase)
   - Login com e-mail e senha (Supabase Auth).
   - Cliente: vê as lojas dele (uma = abre direto).
   - Aliber (administradores): visão geral de todas as lojas, cria lojas
     (gera o código que vai no app local), cria os logins dos clientes.
   - A tela do painel é a mesma do app local (painel.js), com outra fonte de dados.
   ====================================================================== */
(() => {
"use strict";
window.ALIBER_ONLINE = true;
const CFG = window.ALIBER_CONFIG;
const SB = window.supabase.createClient(CFG.url, CFG.chave, { auth: { persistSession: true, autoRefreshToken: true } });
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const brl0 = (v) => (v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const int = (v) => (v || 0).toLocaleString("pt-BR");
const pctTxt = (a, b) => (b > 0 ? (a / b * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%" : "–");
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const quando = (s) => s ? new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca";
const MIN_ATRASO = 15;   // loja sem mandar dados há mais que isso = aviso

let SOU_ADMIN = false, LOJA = null, MINHAS = [], PERIODO_ADM = "hoje";

/* ---------------------------------------------------------------- fonte de dados do painel */
window.FONTE = {
  async estado() {
    const { data, error } = await SB.from("lojas").select("id, nome, empresa_pdv, ultimo_envio, ultima_venda, nomes_formas").eq("id", LOJA.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) { const e = new Error("Sem acesso a esta loja."); e.status = 403; throw e; }
    LOJA = { ...LOJA, ...data };
    const atraso = data.ultimo_envio ? (Date.now() - Date.parse(data.ultimo_envio)) / 60000 : Infinity;
    return {
      local: false, versao: data.ultimo_envio || "", erro: null, lidoEm: data.ultimo_envio, conferidoEm: null,
      empresa: data.empresa_pdv || data.nome, temDados: !!data.ultimo_envio, hoje: iso(new Date()),
      aviso: !data.ultimo_envio ? null : atraso > MIN_ATRASO ? `A loja não manda dados desde ${quando(data.ultimo_envio)}. Confira se o computador do PDV+ está ligado e com internet.` : null,
      textoSituacao: `Dados da loja de ${quando(data.ultimo_envio)}`,
      semEnvio: !data.ultimo_envio,
    };
  },
  async dados(ini, fim) {
    const vendas = [], produtos = [];
    const COLS = "id, dia, hora, dt, num, caixa, tipo, cancelada, apagada, aberta, receb, total, itens, entrega, servico, acresc, desconto, custo, st, fat, modelo, pags, prods";
    for (let de = 0; ; de += 1000) {
      const { data, error } = await SB.from("vendas").select(COLS).eq("loja_id", LOJA.id).gte("dia", ini).lte("dia", fim).order("id").range(de, de + 999);
      if (error) throw new Error(error.message);
      for (const v of data) {
        for (const [nome, qtd, valor] of v.prods || []) produtos.push([v.id, nome, qtd, valor]);
        delete v.prods;
        vendas.push(v);
      }
      if (data.length < 1000) break;
    }
    return {
      empresa: LOJA.empresa_pdv || LOJA.nome, lidoEm: LOJA.ultimo_envio, ultima: LOJA.ultima_venda,
      caixas: [...new Set(vendas.map((v) => v.caixa))].sort(), vendas, produtos,
      nomesFormas: LOJA.nomes_formas || {}, versao: LOJA.ultimo_envio || "", hoje: iso(new Date()),
    };
  },
};

/* ---------------------------------------------------------------- telas */
const TELAS = ["#tela-login", "#tela-primeiro", "#tela-lojas", "#tela-escolher"];
function tela(qual) {
  for (const t of TELAS) $(t).hidden = t !== qual;
  if (qual) { window.pararPainel?.(); window.mostrarTela?.("nenhuma"); }
  $("#bt-lojas").hidden = !(SOU_ADMIN || MINHAS.length > 1) || qual === "#tela-lojas" || qual === "#tela-escolher";
  const logado = !["#tela-login", "#tela-primeiro"].includes(qual);
  $("#bt-sair").hidden = !logado; $("#bt-minhasenha").hidden = !logado;
  $("#situacao").hidden = qual !== null;
}

async function abrirLoja(l) {
  LOJA = l;
  tela(null);
  $("#situacao").hidden = false;
  history.replaceState(null, "", "#loja=" + l.id);
  const e = await window.FONTE.estado().catch(() => null);
  if (e?.semEnvio) {
    window.mostrarTela("espera");
    $("#espera-tit").textContent = l.nome;
    $("#espera-msg").textContent = "Esta loja ainda não mandou nenhuma venda. No computador do PDV+, abra o Aliber Painel > Configurações > Painel online, cole o código da loja e marque “Enviar para o painel online”.";
    window.situacao("erro", "Aguardando o primeiro envio");
    return;
  }
  window.iniciarPainel();
}

async function depoisDoLogin() {
  const { data: { user } } = await SB.auth.getUser();
  if (!user) return tela("#tela-login");
  $("#quem").textContent = user.email;
  SOU_ADMIN = !!(await SB.rpc("eh_admin")).data;
  const { data: lojas, error } = await SB.from("lojas").select("id, nome, empresa_pdv, ultimo_envio, ultima_venda, nomes_formas, ativa").order("nome");
  if (error) { alert(error.message); return tela("#tela-login"); }
  MINHAS = lojas || [];
  const pedida = (location.hash.match(/loja=([0-9a-f-]{36})/) || [])[1];
  const alvo = MINHAS.find((l) => l.id === pedida);
  if (alvo) return abrirLoja(alvo);
  if (SOU_ADMIN) return mostrarLojas();
  if (MINHAS.length === 1) return abrirLoja(MINHAS[0]);
  if (!MINHAS.length) { tela("#tela-escolher"); $("#lista-escolher").innerHTML = `<p class="dica-txt">Seu login ainda não está ligado a nenhuma loja. Fale com a Aliber.</p>`; return; }
  tela("#tela-escolher");
  $("#lista-escolher").innerHTML = MINHAS.map((l) => `<button class="bt" type="button" data-id="${l.id}" style="justify-content:space-between;width:100%">
    <span><b>${esc(l.nome)}</b><br><span class="dica-txt">${esc(l.empresa_pdv || "")}</span></span><span>Abrir →</span></button>`).join("");
}

/* ---------------------------------------------------------------- login e primeiro acesso */
$("#form-login").onsubmit = async (e) => {
  e.preventDefault(); $("#login-erro").textContent = "";
  const { error } = await SB.auth.signInWithPassword({ email: $("#l-email").value.trim(), password: $("#l-senha").value });
  if (error) { $("#login-erro").textContent = /invalid/i.test(error.message) ? "E-mail ou senha incorretos." : error.message; return; }
  $("#l-senha").value = "";
  depoisDoLogin();
};
$("#lk-primeiro").onclick = (e) => { e.preventDefault(); tela("#tela-primeiro"); };
$("#lk-voltar-login").onclick = (e) => { e.preventDefault(); tela("#tela-login"); };
$("#form-primeiro").onsubmit = async (e) => {
  e.preventDefault(); $("#primeiro-erro").textContent = "";
  if ($("#p-senha").value !== $("#p-senha2").value) { $("#primeiro-erro").textContent = "As duas senhas não são iguais."; return; }
  try {
    await contas({ acao: "primeiro_acesso", email: $("#p-email").value.trim(), senha: $("#p-senha").value, senhaTecnico: $("#p-tecnico").value }, false);
    const { error } = await SB.auth.signInWithPassword({ email: $("#p-email").value.trim(), password: $("#p-senha").value });
    if (error) throw new Error(error.message);
    depoisDoLogin();
  } catch (err) { $("#primeiro-erro").textContent = err.message; }
};
$("#bt-sair").onclick = async () => { await SB.auth.signOut(); SOU_ADMIN = false; MINHAS = []; LOJA = null; history.replaceState(null, "", location.pathname); iniciar(); };
$("#bt-lojas").onclick = () => { history.replaceState(null, "", location.pathname); SOU_ADMIN ? mostrarLojas() : depoisDoLogin(); };
$("#lista-escolher").onclick = (e) => { const b = e.target.closest("button[data-id]"); if (b) abrirLoja(MINHAS.find((l) => l.id === b.dataset.id)); };
$("#bt-minhasenha").onclick = () => modal(`<h2>Trocar minha senha</h2>
  <label class="campo"><span>Senha nova (mínimo 6 caracteres)</span><input type="password" id="m-s1" autocomplete="new-password"></label>
  <label class="campo"><span>Repita a senha nova</span><input type="password" id="m-s2" autocomplete="new-password"></label>
  <div class="linha"><button class="bt pri" id="m-ok" type="button">Salvar</button><span class="erro-txt" id="m-erro"></span></div>`, () => {
  $("#m-ok").onclick = async () => {
    if ($("#m-s1").value.length < 6) return ($("#m-erro").textContent = "A senha precisa ter pelo menos 6 caracteres.");
    if ($("#m-s1").value !== $("#m-s2").value) return ($("#m-erro").textContent = "As duas senhas não são iguais.");
    const { error } = await SB.auth.updateUser({ password: $("#m-s1").value });
    $("#m-erro").innerHTML = error ? esc(error.message) : `<span style="color:var(--ok)">Senha trocada.</span>`;
  };
});

/* ---------------------------------------------------------------- função "contas" (logins) */
async function contas(corpo, comLogin = true) {
  const headers = { "Content-Type": "application/json", apikey: CFG.chave };
  if (comLogin) { const { data } = await SB.auth.getSession(); headers.Authorization = "Bearer " + (data.session?.access_token || ""); }
  const r = await fetch(`${CFG.url}/functions/v1/contas`, { method: "POST", headers, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}

/* ---------------------------------------------------------------- janela (modal) */
function modal(html, depois) {
  $("#modal-corpo").innerHTML = html;
  $("#modal").hidden = $("#modal-fundo").hidden = false;
  depois?.();
}
const fecharModal = () => { $("#modal").hidden = $("#modal-fundo").hidden = true; };
$("#modal-fechar").onclick = $("#modal-fundo").onclick = fecharModal;

/* ---------------------------------------------------------------- visão geral da Aliber */
function periodoAdm() {
  const h = new Date(), hoje = iso(h);
  if (PERIODO_ADM === "hoje") return [hoje, hoje];
  if (PERIODO_ADM === "7") { const d = new Date(); d.setDate(d.getDate() - 6); return [iso(d), hoje]; }
  return [iso(new Date(h.getFullYear(), h.getMonth(), 1)), hoje];
}
async function mostrarLojas() {
  tela("#tela-lojas");
  document.querySelectorAll("#adm-periodo button").forEach((b) => b.classList.toggle("on", b.dataset.p === PERIODO_ADM));
  $("#adm-lista").innerHTML = `<p class="dica-txt">Carregando…</p>`;
  const [ini, fim] = periodoAdm();
  const { data, error } = await SB.rpc("resumo_lojas", { p_ini: ini, p_fim: fim });
  if (error) { $("#adm-lista").innerHTML = `<p class="erro-txt">${esc(error.message)}</p>`; return; }
  MINHAS = data;
  const tot = data.reduce((a, l) => ({ total: a.total + l.total, fat: a.fat + l.fat_total, qtd: a.qtd + Number(l.qtd) }), { total: 0, fat: 0, qtd: 0 });
  const online = data.filter((l) => l.ultimo_envio && Date.now() - Date.parse(l.ultimo_envio) < MIN_ATRASO * 60000).length;
  $("#adm-kpis").innerHTML = `
    <div class="kpi destaque"><div class="r">Faturado (todas as lojas)</div><div class="v n">${pctTxt(tot.fat, tot.total)}</div><div class="d n">${brl0(tot.fat)} de ${brl0(tot.total)}</div></div>
    <div class="kpi"><div class="r">Vendido</div><div class="v n">${brl0(tot.total)}</div><div class="d n">${int(tot.qtd)} cupons</div></div>
    <div class="kpi"><div class="r">Lojas</div><div class="v n">${int(data.length)}</div><div class="d n">${int(data.filter((l) => l.ativa).length)} ativas</div></div>
    <div class="kpi ${online < data.length ? "alerta" : ""}"><div class="r">Mandando dados agora</div><div class="v n">${int(online)} de ${int(data.length)}</div><div class="d n">nos últimos ${MIN_ATRASO} min</div></div>`;
  $("#adm-lista").innerHTML = data.length ? `<table><thead><tr><th>Loja</th><th style="text-align:left">Situação</th><th>Vendido</th><th>Faturado</th><th>% faturado</th><th style="text-align:left">Acessos</th><th></th></tr></thead><tbody>` +
    data.map((l) => {
      const min = l.ultimo_envio ? (Date.now() - Date.parse(l.ultimo_envio)) / 60000 : Infinity;
      const sit = !l.ativa ? `<span class="tag bad">Desativada</span>` : !l.ultimo_envio ? `<span class="tag sem">Sem envio ainda</span>`
        : min < MIN_ATRASO ? `<span class="tag ok">● Online</span>` : `<span class="tag ${min < 1440 ? "sem" : "bad"}">Último envio ${quando(l.ultimo_envio)}</span>`;
      const p = l.total > 0 ? l.fat_total / l.total * 100 : 0;
      return `<tr><td><b>${esc(l.nome)}</b><span class="mini">${esc(l.empresa_pdv || "")}${l.versao_app ? " · app " + esc(l.versao_app) : ""}</span></td>
        <td style="text-align:left">${sit}</td><td class="n">${brl0(l.total)}<span class="mini">${int(l.qtd)} cupons</span></td>
        <td class="n">${brl0(l.fat_total)}<span class="mini">${int(l.fat_qtd)} cupons</span></td>
        <td class="n"><span class="pct ${l.total ? (p >= 95 ? "b" : p >= 70 ? "m" : "r") : ""}">${pctTxt(l.fat_total, l.total)}</span></td>
        <td style="text-align:left">${int(l.acessos)} login(s)</td>
        <td style="white-space:nowrap"><button class="bt" data-abrir="${l.id}" type="button">Abrir</button> <button class="bt" data-acessos="${l.id}" type="button">Acessos</button> <button class="bt" data-mais="${l.id}" type="button">⋯</button></td></tr>`;
    }).join("") + `</tbody></table>`
    : `<div class="vazio">Nenhuma loja ainda. Clique em “Nova loja”.</div>`;
}
document.querySelectorAll("#adm-periodo button").forEach((b) => (b.onclick = () => { PERIODO_ADM = b.dataset.p; mostrarLojas(); }));
$("#adm-lista").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const l = MINHAS.find((x) => x.id === (b.dataset.abrir || b.dataset.acessos || b.dataset.mais));
  if (b.dataset.abrir) abrirLoja(l);
  else if (b.dataset.acessos) abrirAcessos(l);
  else if (b.dataset.mais) abrirMais(l);
};

function mostrarCodigo(nomeLoja, codigo) {
  modal(`<h2>Código da loja ${esc(nomeLoja)}</h2>
    <p class="dica-txt">No computador do PDV+ da loja: abra o <b>Aliber Painel</b> > <b>Configurações</b> > <b>Painel online</b>, cole este código, marque “Enviar para o painel online” e clique em Salvar.</p>
    <div class="endereco" style="font-size:17px;text-align:center">${esc(codigo)}</div>
    <div class="linha"><button class="bt pri" id="m-copiar" type="button">Copiar código</button><span class="dica-txt" id="m-copiado"></span></div>
    <p class="dica-txt"><b>Guarde agora:</b> por segurança o código não aparece de novo. Se perder, gere outro (o anterior para de funcionar).</p>`, () => {
    $("#m-copiar").onclick = async () => { try { await navigator.clipboard.writeText(codigo); $("#m-copiado").textContent = "Copiado!"; } catch { $("#m-copiado").textContent = "Selecione e copie o código acima."; } };
  });
}

$("#bt-nova-loja").onclick = () => modal(`<h2>Nova loja</h2>
  <label class="campo"><span>Nome da loja (como a Aliber chama o cliente)</span><input id="m-nome" autocomplete="off"></label>
  <div class="linha"><button class="bt pri" id="m-ok" type="button">Criar loja</button><span class="erro-txt" id="m-erro"></span></div>`, () => {
  $("#m-nome").focus();
  $("#m-ok").onclick = async () => {
    const { data, error } = await SB.rpc("criar_loja", { p_nome: $("#m-nome").value });
    if (error) return ($("#m-erro").textContent = error.message);
    const r = Array.isArray(data) ? data[0] : data;
    mostrarCodigo(r.nome, r.codigo);
    mostrarLojas();
  };
});

async function abrirAcessos(l) {
  modal(`<h2>Acessos · ${esc(l.nome)}</h2><p class="dica-txt">Quem pode ver esta loja no painel online.</p>
    <div class="achados" id="m-lista"><p class="dica-txt">Carregando…</p></div>
    <h3 style="margin-top:6px">Dar acesso</h3>
    <label class="campo"><span>E-mail do cliente</span><input id="m-email" type="email" autocomplete="off"></label>
    <label class="campo"><span>Senha inicial (mínimo 6; se o e-mail já tiver login, deixe vazio)</span><input id="m-senha" type="text" autocomplete="off"></label>
    <div class="linha"><button class="bt pri" id="m-ok" type="button">Dar acesso</button><span class="erro-txt" id="m-erro"></span></div>
    <p class="dica-txt">Passe ao cliente o endereço <b>${esc(location.origin + location.pathname)}</b>, o e-mail e a senha. Ele pode trocar a senha depois em “Trocar minha senha”.</p>`, () => {
    const carregar = async () => {
      try {
        const { acessos } = await contas({ acao: "listar_acessos", loja_id: l.id });
        $("#m-lista").innerHTML = acessos.length ? acessos.map((a) => `<div class="versao"><div class="topo-v"><b>${esc(a.email)}</b>
          <span><button class="bt" type="button" data-senha="${a.user_id}" data-email="${esc(a.email)}">Nova senha</button> <button class="bt" type="button" data-tirar="${a.user_id}" data-email="${esc(a.email)}">Tirar acesso</button></span></div></div>`).join("")
          : `<p class="dica-txt">Ninguém ainda.</p>`;
      } catch (e) { $("#m-lista").innerHTML = `<p class="erro-txt">${esc(e.message)}</p>`; }
    };
    carregar();
    $("#m-ok").onclick = async () => {
      $("#m-erro").textContent = "";
      try {
        const r = await contas({ acao: "criar_acesso", loja_id: l.id, email: $("#m-email").value.trim(), senha: $("#m-senha").value });
        $("#m-email").value = $("#m-senha").value = "";
        $("#m-erro").innerHTML = `<span style="color:var(--ok)">Acesso liberado.</span> ${esc(r.aviso || "")}`;
        carregar(); mostrarLojasSilencioso();
      } catch (e) { $("#m-erro").textContent = e.message; }
    };
    $("#m-lista").onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      try {
        if (b.dataset.tirar) {
          if (!confirm(`Tirar o acesso de ${b.dataset.email} a ${l.nome}?`)) return;
          await contas({ acao: "remover_acesso", loja_id: l.id, user_id: b.dataset.tirar });
          carregar(); mostrarLojasSilencioso();
        } else if (b.dataset.senha) {
          const s = prompt(`Nova senha para ${b.dataset.email} (mínimo 6 caracteres):`);
          if (!s) return;
          await contas({ acao: "trocar_senha", user_id: b.dataset.senha, senha: s });
          alert("Senha trocada.");
        }
      } catch (err) { alert(err.message); }
    };
  });
}
function mostrarLojasSilencioso() { if (!$("#tela-lojas").hidden) mostrarLojas(); }

function abrirMais(l) {
  modal(`<h2>${esc(l.nome)}</h2>
    <label class="campo"><span>Nome</span><input id="m-nome" value="${esc(l.nome)}"></label>
    <label class="chave">Loja ativa (recebe vendas) <input type="checkbox" id="m-ativa" ${l.ativa ? "checked" : ""}></label>
    <div class="linha"><button class="bt pri" id="m-salvar" type="button">Salvar</button><span class="erro-txt" id="m-erro"></span></div>
    <h3>Código da loja</h3>
    <p class="dica-txt">Gerar um código novo faz o antigo parar de funcionar: será preciso colar o novo no app da loja.</p>
    <button class="bt" id="m-codigo" type="button">Gerar código novo</button>
    <h3>Excluir</h3>
    <p class="dica-txt">Apaga a loja e todas as vendas dela do painel online (o PDV+ e o app da loja não são afetados).</p>
    <button class="bt" id="m-excluir" type="button" style="color:var(--bad)">Excluir loja</button>`, () => {
    $("#m-salvar").onclick = async () => {
      const { error } = await SB.rpc("editar_loja", { p_loja: l.id, p_nome: $("#m-nome").value, p_ativa: $("#m-ativa").checked });
      if (error) return ($("#m-erro").textContent = error.message);
      fecharModal(); mostrarLojas();
    };
    $("#m-codigo").onclick = async () => {
      if (!confirm("Gerar um código novo? O código antigo para de funcionar.")) return;
      const { data, error } = await SB.rpc("novo_codigo_loja", { p_loja: l.id });
      if (error) return ($("#m-erro").textContent = error.message);
      mostrarCodigo(l.nome, data);
    };
    $("#m-excluir").onclick = async () => {
      const txt = prompt(`Para excluir, digite o nome da loja: ${l.nome}`);
      if (txt === null) return;
      if (txt.trim() !== l.nome) return alert("O nome não confere. Nada foi excluído.");
      try { await contas({ acao: "excluir_loja", loja_id: l.id }); fecharModal(); mostrarLojas(); } catch (e) { alert(e.message); }
    };
  });
}

$("#bt-admins").onclick = () => modal(`<h2>Pessoas da Aliber</h2><p class="dica-txt">Quem entra como Aliber vê todas as lojas e cria lojas e acessos.</p>
  <div class="achados" id="m-lista"><p class="dica-txt">Carregando…</p></div>
  <h3>Adicionar</h3>
  <label class="campo"><span>E-mail</span><input id="m-email" type="email" autocomplete="off"></label>
  <label class="campo"><span>Senha inicial (mínimo 6; se o e-mail já tiver login, deixe vazio)</span><input id="m-senha" type="text" autocomplete="off"></label>
  <div class="linha"><button class="bt pri" id="m-ok" type="button">Adicionar</button><span class="erro-txt" id="m-erro"></span></div>`, () => {
  const carregar = async () => {
    try {
      const { admins, eu } = await contas({ acao: "listar_admins" });
      $("#m-lista").innerHTML = admins.map((a) => `<div class="versao"><div class="topo-v"><b>${esc(a.email)}</b>
        ${a.user_id === eu ? `<span class="tag az">Você</span>` : `<button class="bt" type="button" data-tirar="${a.user_id}" data-email="${esc(a.email)}">Remover</button>`}</div></div>`).join("");
    } catch (e) { $("#m-lista").innerHTML = `<p class="erro-txt">${esc(e.message)}</p>`; }
  };
  carregar();
  $("#m-ok").onclick = async () => {
    try { await contas({ acao: "criar_admin", email: $("#m-email").value.trim(), senha: $("#m-senha").value }); $("#m-email").value = $("#m-senha").value = ""; $("#m-erro").innerHTML = `<span style="color:var(--ok)">Adicionado.</span>`; carregar(); }
    catch (e) { $("#m-erro").textContent = e.message; }
  };
  $("#m-lista").onclick = async (e) => {
    const b = e.target.closest("button[data-tirar]"); if (!b) return;
    if (!confirm(`Remover ${b.dataset.email} da Aliber?`)) return;
    try { await contas({ acao: "remover_admin", user_id: b.dataset.tirar }); carregar(); } catch (err) { alert(err.message); }
  };
});

/* ---------------------------------------------------------------- início */
async function iniciar() {
  const { data } = await SB.auth.getSession();
  if (data.session) return depoisDoLogin();
  tela("#tela-login");
  const { data: tem } = await SB.rpc("tem_admin");
  $("#lk-primeiro").hidden = !!tem;
}
SB.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") tela("#tela-login"); });
// painel.js carrega depois deste arquivo: começa quando a página inteira estiver pronta
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else setTimeout(iniciar, 0);
})();
