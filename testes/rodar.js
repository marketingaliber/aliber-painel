// Teste de ponta a ponta no Linux (sem Electron): banco falso do PDV+ em WAL,
// servidor do painel, venda nova entrando, acesso pela rede com senha e tela (Playwright).
// Uso: node testes/rodar.js   (fotos em /tmp/painel-*.png)
//      node testes/rodar.js --sem-tela   (só o motor; é o que roda no GitHub antes de publicar)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bancoExemplo } from "./banco-falso.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-teste-"));
const pdv = path.join(tmp, "PDV+");
const pastaDb = path.join(pdv, ".dart_tool", "sqflite_common_ffi", "databases");
fs.mkdirSync(pastaDb, { recursive: true });
const arqDb = path.join(pastaDb, "navi_db.db");
const db = new DatabaseSync(arqDb);
db.exec("pragma journal_mode=wal; pragma wal_autocheckpoint=0;");   // vendas novas ficam só no -wal, como no PDV+
bancoExemplo(db);
process.env.HOME = tmp;                                                  // procurarBancos acha o PDV+ falso

const dados = await import("../core/dados.js");
const servico = await import("../core/servico.js");
const servidor = await import("../core/servidor.js");
dados.iniciar(path.join(tmp, "dados"));
dados.salvarConfig({ intervaloS: 10, porta: 18790 });
const semTela = process.argv.includes("--sem-tela");
if (process.platform === "win32") dados.salvarConfig({ pastaPdv: pdv });   // no Windows a busca olha C:\, AppData...
let falhas = 0;
const conferir = (ok, msg) => { console.log((ok ? "OK   " : "FALHA") + " " + msg); if (!ok) falhas++; };

await servico.ler();
conferir(dados.config().pastaPdv === pdv, "achou o banco sozinho: " + dados.config().pastaPdv);
conferir(!!servico.atual().dados, "leu as vendas (" + (servico.atual().dados?.vendas.length) + ", " + servico.atual().dados?.ms + " ms)");
const porta = await servidor.iniciar({ versao: "teste" });
const base = `http://127.0.0.1:${porta}`;
const get = async (u, op) => { const r = await fetch(base + u, op); return { st: r.status, j: await r.json().catch(() => null) }; };

const hoje = (await get("/api/estado")).j.hoje;
let r = await get(`/api/dados?ini=${hoje.slice(0, 8)}01&fim=${hoje}`);
conferir(r.st === 200 && r.j.vendas.length > 50, "dados do mês: " + r.j.vendas.length + " vendas");
const v1 = (await get("/api/estado")).j.versao;

// venda nova (só no -wal): R$ 123,45 em Pix, sem nota
const agora = new Date(); const dt = `${hoje}T${String(agora.getHours()).padStart(2, "0")}:00:00`;
db.prepare("insert into venda values ('novo1',9,99999,?,?,null,0,1,123.45,123.45,0,0,0,0,0,null,null)").run(dt, dt);
db.prepare("insert into venda_item values ('novo1i','novo1','p1',null,0,1,123.45,10)").run();
db.prepare("insert into venda_forma_pagamento values ('novo1p','novo1',null,0,3,123.45)").run();
conferir(fs.statSync(arqDb + "-wal").size > 0, "venda nova está no -wal");
await servico.ler();
const e2 = (await get("/api/estado")).j;
conferir(e2.versao > v1, "percebeu a venda nova (versão " + v1 + " → " + e2.versao + ")");
r = await get(`/api/dados?ini=${hoje}&fim=${hoje}`);
const nova = r.j.vendas.find((v) => v.id === "novo1");
conferir(nova && nova.total === 123.45 && !nova.fat && nova.caixa === "009", "venda nova aparece como não faturada no caixa 009");
await servico.ler();
conferir((await get("/api/estado")).j.versao === e2.versao, "sem mudança no banco = não relê");

// pela rede: precisa estar ligado + senha
const ip = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === "IPv4" && !i.internal)?.address;
if (ip) {
  const rede = (u, op) => fetch(`http://${ip}:${porta}${u}`, op).then(async (x) => ({ st: x.status, j: await x.json().catch(() => null), h: x.headers }));
  conferir((await rede("/api/estado")).st === 401, "rede desligada: recusa (" + ip + ")");
  dados.salvarConfig({ senhaRedeNova: "4321", acessoRede: true });
  conferir((await rede("/api/dados?ini=2020-01-01&fim=2030-01-01")).st === 401, "rede ligada sem senha: recusa");
  const ruim = await rede("/api/entrar", { method: "POST", headers: { "X-Aliber": "1", "Content-Type": "application/json" }, body: '{"senha":"0000"}' });
  conferir(ruim.st === 401, "senha errada: recusa");
  const bom = await rede("/api/entrar", { method: "POST", headers: { "X-Aliber": "1", "Content-Type": "application/json" }, body: '{"senha":"4321"}' });
  const ck = (bom.h.get("set-cookie") || "").split(";")[0];
  conferir(bom.st === 200 && ck.startsWith("aliber_painel="), "senha certa: entra");
  conferir((await rede("/api/estado", { headers: { cookie: ck } })).st === 200, "com a sessão: lê");
  conferir((await rede("/api/config", { headers: { cookie: ck } })).st === 403, "configurações pela rede: bloqueadas");
  conferir((await get("/api/config", { method: "POST", body: "{}" })).st === 403, "POST sem o cabeçalho próprio: bloqueado");
} else console.log("(sem IP de rede: pulei o teste de acesso pela rede)");

if (semTela) { servidor.parar(); db.close(); console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo (sem a tela)."); process.exit(falhas ? 1 : 0); }
// tela
const { chromium } = await import("/opt/npm-tools/node_modules/playwright/index.mjs");
const nav = await chromium.launch();
const pg = await nav.newPage({ viewport: { width: 1366, height: 900 } });
const errosTela = [];
pg.on("pageerror", (e) => errosTela.push(e.message));
pg.on("console", (m) => { if (m.type() === "error") errosTela.push(m.text()); });
await pg.goto(base + "/");
await pg.waitForSelector("#kpis .kpi", { timeout: 10000 });
await pg.screenshot({ path: "/tmp/painel-1.png", fullPage: true });
const antes = await pg.textContent("#kpis");
// outra venda nova com a tela aberta: tem que aparecer sozinha (verificação a cada 15 s)
db.prepare("insert into venda values ('novo2',9,100000,?,?,null,0,1,1000,1000,0,0,0,0,0,null,null)").run(dt, dt);
db.prepare("insert into venda_item values ('novo2i','novo2','p9',null,0,1,1000,10)").run();
db.prepare("insert into venda_forma_pagamento values ('novo2p','novo2',null,0,1,1000)").run();
await servico.ler();
await pg.waitForFunction((a) => document.querySelector("#kpis").textContent !== a, antes, { timeout: 20000 }).then(() => conferir(true, "tela atualizou sozinha com a venda nova")).catch(() => conferir(false, "tela atualizou sozinha"));
await pg.click("#bt-config"); await pg.waitForTimeout(500);
await pg.screenshot({ path: "/tmp/painel-2.png" });
const cel = await nav.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
if (ip) {
  await cel.goto(`http://${ip}:${porta}/`); await cel.waitForSelector("#senha"); await cel.screenshot({ path: "/tmp/painel-3.png" });
  await cel.fill("#senha", "4321"); await cel.click("#form-senha button"); await cel.waitForSelector("#kpis .kpi", { timeout: 10000 });
  await cel.screenshot({ path: "/tmp/painel-4.png", fullPage: true });
  conferir(await cel.isHidden("#bt-config"), "celular não vê o botão Configurações");
}
conferir(!errosTela.length, "tela sem erros" + (errosTela.length ? ": " + errosTela.join(" | ") : ""));
await nav.close();
servidor.parar(); db.close();
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
