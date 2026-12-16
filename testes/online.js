// Teste da tela ONLINE (docs/) com o Supabase "de mentira" dentro do navegador (Playwright intercepta).
// Uso: node ferramentas/montar-online.mjs && node testes/online.js   (fotos em /tmp/online-*.png)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { bancoExemplo } from "./banco-falso.js";
import { lerVendas } from "../core/leitura.js";
import { montarLinhas, inicioJanela } from "../core/nuvem.js";

const raiz = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "online-teste-"));
const db = new DatabaseSync(path.join(tmp, "navi_db.db")); bancoExemplo(db); db.close();
const d = await lerVendas(path.join(tmp, "navi_db.db"));
const linhas = montarLinhas(d, inicioJanela());

// servidor dos arquivos de docs/
const TIPOS = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const est = http.createServer((q, r) => {
  const f = path.join(raiz, "docs", decodeURIComponent(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
  try { r.writeHead(200, { "Content-Type": TIPOS[path.extname(f)] || "application/octet-stream" }); r.end(fs.readFileSync(f)); } catch { r.writeHead(404); r.end(); }
});
await new Promise((r) => est.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${est.address().port}/`;

const LOJA = { id: "11111111-2222-3333-4444-555555555555", nome: "Restaurante Exemplo", empresa_pdv: "RESTAURANTE EXEMPLO LTDA", ultimo_envio: new Date().toISOString(),
  ultima_venda: linhas.map((l) => l.dia).sort().pop(), nomes_formas: { 5: "Vale alimentação" }, ativa: true };
const LOJA2 = { id: "99999999-2222-3333-4444-555555555555", nome: "Pizzaria Sem Envio", empresa_pdv: null, ultimo_envio: null, ultima_venda: null, nomes_formas: {}, ativa: true };
let ADMIN = true;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u1", exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated", email: "dono@teste.com" })}.x`;
const chamadas = [];

async function supabaseFalso(route) {
  const req = route.request(), u = new URL(req.url()), p = u.pathname;
  const json = (obj, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: JSON.stringify(obj) });
  if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  chamadas.push(p + u.search);
  const user = { id: "u1", aud: "authenticated", role: "authenticated", email: "dono@teste.com" };
  if (p === "/auth/v1/token") {
    const b = JSON.parse(req.postData() || "{}");
    if (b.password !== "certa") return json({ error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
    return json({ access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r", user });
  }
  if (p === "/auth/v1/user") return json(user);
  if (p === "/auth/v1/logout") return route.fulfill({ status: 204 });
  if (p === "/rest/v1/rpc/tem_admin") return json(true);
  if (p === "/rest/v1/rpc/eh_admin") return json(ADMIN);
  if (p === "/rest/v1/lojas") {
    const lojas = ADMIN ? [LOJA, LOJA2] : [LOJA];
    const id = (u.searchParams.get("id") || "").replace("eq.", "");
    if (id) { const l = lojas.find((x) => x.id === id); return json(req.headers()["accept"]?.includes("vnd.pgrst.object") ? l : (l ? [l] : [])); }
    return json(lojas);
  }
  if (p === "/rest/v1/rpc/resumo_lojas") {
    return json([{ ...LOJA, qtd: 50, total: 4000, fat_qtd: 40, fat_total: 3000, acessos: 1, versao_app: "1.1.0", criado_em: "" },
      { ...LOJA2, qtd: 0, total: 0, fat_qtd: 0, fat_total: 0, acessos: 0, versao_app: null, criado_em: "" }]);
  }
  if (p === "/rest/v1/vendas") {
    const ini = u.searchParams.get("dia").replace("gte.", "");
    const fims = u.searchParams.getAll("dia").find((x) => x.startsWith("lte.")).replace("lte.", "");
    const faixa = (req.headers()["range"] || "0-999").split("-").map(Number);
    const todas = linhas.filter((l) => l.dia >= ini && l.dia <= fims).sort((a, b) => a.id.localeCompare(b.id));
    return json(todas.slice(faixa[0], faixa[1] + 1));
  }
  if (p === "/functions/v1/contas") {
    const b = JSON.parse(req.postData() || "{}");
    if (b.acao === "listar_acessos") return json({ acessos: [{ user_id: "u2", email: "dono@cliente.com" }] });
    if (b.acao === "listar_admins") return json({ admins: [{ user_id: "u1", email: "dono@teste.com" }], eu: "u1" });
    return json({ ok: true });
  }
  if (p === "/rest/v1/rpc/criar_loja") return json([{ id: "novo", nome: "Nova", codigo: "ALB-ABCDEF0123456789ABCDEF01" }]);
  return json({ message: "rota não simulada " + p }, 404);
}

const { chromium } = await import("/opt/npm-tools/node_modules/playwright/index.mjs");
const nav = await chromium.launch();
let falhas = 0;
const conferir = (ok, msg) => { console.log((ok ? "OK   " : "FALHA") + " " + msg); if (!ok) falhas++; };
const erros = [];
async function pagina(vp) {
  const ctx = await nav.newContext({ viewport: vp, deviceScaleFactor: vp.width < 500 ? 2 : 1 });
  await ctx.route(/supabase\.co/, supabaseFalso);
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => erros.push(e.message));
  pg.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) erros.push(m.text()); });
  return pg;
}

// Aliber (admin)
let pg = await pagina({ width: 1366, height: 900 });
await pg.goto(base);
await pg.waitForSelector("#tela-login:not([hidden])");
await pg.screenshot({ path: "/tmp/online-1-login.png" });
await pg.fill("#l-email", "dono@teste.com"); await pg.fill("#l-senha", "errada"); await pg.click("#form-login button");
await pg.waitForFunction(() => document.querySelector("#login-erro").textContent.length > 0);
conferir(/incorretos/.test(await pg.textContent("#login-erro")), "senha errada: mensagem em português");
await pg.fill("#l-senha", "certa"); await pg.click("#form-login button");
await pg.waitForSelector("#tela-lojas:not([hidden]) #adm-lista table");
await pg.screenshot({ path: "/tmp/online-2-lojas.png", fullPage: true });
conferir((await pg.textContent("#adm-lista")).includes("Pizzaria Sem Envio"), "Aliber vê a lista de lojas");
await pg.click("#bt-nova-loja"); await pg.fill("#m-nome", "Nova"); await pg.click("#m-ok");
await pg.waitForSelector("#modal-corpo .endereco");
conferir((await pg.textContent("#modal-corpo")).includes("ALB-ABCDEF0123456789ABCDEF01"), "nova loja mostra o código");
await pg.screenshot({ path: "/tmp/online-3-codigo.png" });
await pg.click("#modal-fechar");
await pg.click(`[data-acessos="${LOJA.id}"]`); await pg.waitForSelector("#m-lista .versao");
await pg.screenshot({ path: "/tmp/online-4-acessos.png" });
await pg.click("#modal-fechar");
await pg.click(`[data-abrir="${LOJA.id}"]`);
await pg.waitForSelector("#painel:not([hidden]) #kpis .kpi", { timeout: 15000 });
await pg.screenshot({ path: "/tmp/online-5-painel.png", fullPage: true });
conferir(!(await pg.isVisible("#bt-config")), "online não mostra Configurações do app");
conferir(await pg.isVisible("#bt-lojas"), "Aliber tem o botão ← Lojas");
// mesmo cálculo do app local: total do mês
const mes = new Date(); const ini = `${mes.getFullYear()}-${String(mes.getMonth() + 1).padStart(2, "0")}-01`;
const esperado = linhas.filter((l) => l.dia >= ini && !l.cancelada && !l.apagada && !l.aberta && !l.receb).reduce((s, l) => s + l.total, 0);
const kpi = await pg.textContent("#kpis .kpi:nth-child(2) .v");
const fmt = esperado.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
conferir(kpi.replace(/\s/g, " ").includes(fmt.replace(/\s/g, " ").replace("R$ ", "").trim()), `vendido do mês igual ao do banco (${fmt} / tela ${kpi})`);
conferir(chamadas.some((c) => c.startsWith("/rest/v1/vendas")), "leu as vendas do Supabase");
await pg.click("#bt-lojas"); await pg.waitForSelector("#tela-lojas:not([hidden])");
await pg.click(`[data-abrir="${LOJA2.id}"]`); await pg.waitForSelector("#tela-espera:not([hidden])");
conferir((await pg.textContent("#espera-msg")).includes("Configurações > Painel online"), "loja sem envio explica o que fazer");
await pg.screenshot({ path: "/tmp/online-6-semenvio.png" });

// cliente no celular
ADMIN = false;
pg = await pagina({ width: 390, height: 844 });
await pg.goto(base);
await pg.waitForSelector("#tela-login:not([hidden])");
await pg.fill("#l-email", "dono@cliente.com"); await pg.fill("#l-senha", "certa"); await pg.click("#form-login button");
await pg.waitForSelector("#painel:not([hidden]) #kpis .kpi", { timeout: 15000 });
conferir(!(await pg.isVisible("#bt-lojas")), "cliente com uma loja: abre direto, sem lista de lojas");
await pg.screenshot({ path: "/tmp/online-7-celular.png", fullPage: true });
conferir((await pg.textContent("#situacao")).includes("Dados da loja de"), "mostra de quando são os dados");
await pg.click("#bt-sair"); await pg.waitForSelector("#tela-login:not([hidden])");
conferir(true, "sair volta para o login");

conferir(!erros.length, "sem erros na tela" + (erros.length ? ": " + erros.slice(0, 3).join(" | ") : ""));
await nav.close(); est.close();
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
