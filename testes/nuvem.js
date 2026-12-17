// Teste do envio para o painel online com um "Supabase de mentira" (mesmo contrato da função receber_vendas).
// Uso: node testes/nuvem.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { bancoExemplo } from "./banco-falso.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nuvem-teste-"));
const arqDb = path.join(tmp, "navi_db.db");
const db = new DatabaseSync(arqDb);
bancoExemplo(db);

// Supabase falso
const CODIGO = "ALB-0123456789ABCDEF01234567";
const nuvemFalsa = { vendas: new Map(), chamadas: [], fora: false, loja: {} };
const corte = `${new Date().getFullYear() - 1}-01-01`;
const srv = http.createServer((req, res) => {
  let t = ""; req.on("data", (c) => (t += c)); req.on("end", () => {
    if (nuvemFalsa.fora) { req.socket.destroy(); return; }
    const { p_codigo, p } = JSON.parse(t);
    nuvemFalsa.chamadas.push({ n: p.vendas.length, rem: p.removidas.length });
    if (req.headers.apikey !== "chave-teste") { res.writeHead(401); return res.end('{"message":"Invalid API key"}'); }
    if (p_codigo !== CODIGO) { res.writeHead(400); return res.end(JSON.stringify({ message: "Código da loja inválido. Confira o código em Configurações > Painel online." })); }
    let n = 0; for (const v of p.vendas) if (v.dia >= corte) { nuvemFalsa.vendas.set(v.id, v); n++; }
    for (const id of p.removidas) { const v = nuvemFalsa.vendas.get(id); if (v) v.apagada = true; }
    nuvemFalsa.loja = { empresa: p.empresa, versao: p.versaoApp, ultima: p.ultimaVenda };
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, gravadas: n, loja: "11111111-2222-3333-4444-555555555555", nome: "Expresso Teste" }));
  });
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));

const dados = await import("../core/dados.js");
const nuvem = await import("../core/nuvem.js");
const { lerVendas } = await import("../core/leitura.js");
nuvem.SUPABASE.url = `http://127.0.0.1:${srv.address().port}`;
nuvem.SUPABASE.chave = "chave-teste";
dados.iniciar(path.join(tmp, "dados"));
let falhas = 0;
const conferir = (ok, msg) => { console.log((ok ? "OK   " : "FALHA") + " " + msg); if (!ok) falhas++; };

let erro = null; try { dados.salvarConfig({ nuvemAtiva: true }); } catch (e) { erro = e.message; }
conferir(/Cole o código/.test(erro || ""), "não liga sem código");
erro = null; try { dados.salvarConfig({ nuvemCodigo: "123" }); } catch (e) { erro = e.message; }
conferir(/inválido/.test(erro || ""), "recusa código mal formado");
dados.salvarConfig({ nuvemCodigo: CODIGO.toLowerCase(), nuvemAtiva: true });
conferir(!JSON.stringify(dados.configPublica()).includes(CODIGO), "a tela não recebe o código inteiro");

let d = await lerVendas(arqDb);
let s = await nuvem.sincronizar(d, { versaoApp: "1.1.0", forcar: true });
const naJanela = d.vendas.filter((v) => v.dia >= corte).length;
conferir(!s.ultimoErro && nuvemFalsa.vendas.size === naJanela, `1º envio: ${nuvemFalsa.vendas.size} de ${naJanela} vendas, em ${nuvemFalsa.chamadas.length} lotes`);
const v0 = [...nuvemFalsa.vendas.values()].find((v) => v.prods.length);
conferir(!!v0 && Array.isArray(v0.pags) && typeof v0.prods[0][0] === "string", "venda leva pagamentos e produtos");
conferir(nuvemFalsa.loja.empresa === "Restaurante Exemplo" && nuvemFalsa.loja.versao === "1.1.0", "empresa e versão enviadas");
conferir(s.lojaNome === "Expresso Teste" && s.linkCelular.endsWith("#loja=11111111-2222-3333-4444-555555555555"), "sabe qual é a loja e monta o link do celular");

nuvemFalsa.chamadas = [];
s = await nuvem.sincronizar(d, {});
conferir(nuvemFalsa.chamadas.length === 0, "sem mudança e sinal de vida em dia: não chama");

// venda nova + nota emitida numa venda antiga sem nota
const hoje = new Date().toISOString().slice(0, 10);
const semNota = db.prepare("select id_venda from venda where id_nota_fiscal is null and data_hora_deletado is null and valor_total > 0 limit 1").get().id_venda;
db.prepare("insert into nota_fiscal values ('nfteste','65',1,1,0,0,1,10)").run();
db.prepare("update venda set id_nota_fiscal='nfteste' where id_venda=?").run(semNota);
db.prepare(`insert into venda values ('nova',1,77777,'${hoje}T12:00:00','${hoje}T12:00:00',null,0,1,30,30,0,0,0,0,0,null,null)`).run();
db.prepare("insert into venda_item values ('novai','nova','p1',null,0,1,30,1)").run();
db.prepare("insert into venda_forma_pagamento values ('novap','nova',null,0,3,30)").run();
// uma venda some do banco
const some = d.vendas.find((v) => v.dia >= corte && v.id !== semNota).id;
db.prepare("delete from venda where id_venda=?").run(some);
d = await lerVendas(arqDb);
nuvemFalsa.chamadas = [];
s = await nuvem.sincronizar(d, {});
conferir(nuvemFalsa.chamadas.length === 1 && nuvemFalsa.chamadas[0].n === 2 && nuvemFalsa.chamadas[0].rem === 1, `só o que mudou: ${JSON.stringify(nuvemFalsa.chamadas)}`);
conferir(nuvemFalsa.vendas.get(semNota)?.fat === true && nuvemFalsa.vendas.get("nova") && nuvemFalsa.vendas.get(some)?.apagada, "nota nova, venda nova e venda removida chegaram");

// internet caiu
nuvemFalsa.fora = true;
db.prepare(`insert into venda values ('nova2',1,77778,'${hoje}T13:00:00','${hoje}T13:00:00',null,0,1,40,40,0,0,0,0,0,null,null)`).run();
d = await lerVendas(arqDb);
s = await nuvem.sincronizar(d, {});
conferir(/Sem conexão/.test(s.ultimoErro || "") && s.proximaTentativa > Date.now(), "sem internet: avisa e espera para tentar de novo");
nuvemFalsa.fora = false;
s = await nuvem.sincronizar(d, {});
conferir(nuvemFalsa.vendas.has("nova2") === false, "respeita a espera antes de tentar de novo");
s = await nuvem.sincronizar(d, { forcar: true });
conferir(!s.ultimoErro && nuvemFalsa.vendas.has("nova2"), "internet voltou: a venda guardada foi");

// código errado
dados.salvarConfig({ nuvemCodigo: "ALB-FFFFFFFFFFFFFFFFFFFFFFFF" }); nuvem.esquecer();
s = await nuvem.sincronizar(d, { forcar: true });
conferir(/Código da loja inválido/.test(s.ultimoErro || ""), "código errado: mostra a mensagem do servidor");

// tela: Configurações > Painel online (botão próprio "Ligar e enviar", sem depender do Salvar)
dados.salvarConfig({ nuvemAtiva: false, acessoRede: false, porta: 18791 }); nuvem.esquecer();
fs.writeFileSync(path.join(dados.pastaDados(), "config.json"), JSON.stringify({ ...dados.config(), nuvemCodigo: "" }));
dados.salvarConfig({ pastaPdv: arqDb });
const servico = await import("../core/servico.js");
const servidor = await import("../core/servidor.js");
await servico.ler(true);
const porta = await servidor.iniciar({ versao: "teste" });
const { chromium } = await import("/opt/npm-tools/node_modules/playwright/index.mjs");
const nav = await chromium.launch();
const pg = await nav.newPage({ viewport: { width: 1366, height: 900 } });
const errosTela = []; pg.on("pageerror", (e) => errosTela.push(e.message));
await pg.goto(`http://127.0.0.1:${porta}/`);
await pg.waitForSelector("#kpis .kpi", { timeout: 15000 });
await pg.click("#bt-config"); await pg.waitForTimeout(400);
conferir((await pg.textContent("#c-nuvem-sit")).includes("Cole o código"), "desligado explica o que fazer");
// erro em OUTRA parte das Configurações não atrapalha o painel online
await pg.check("#c-rede");
await pg.fill("#c-codigo", CODIGO.toLowerCase());
await pg.click("#bt-nuvem-ligar");
await pg.waitForSelector("#c-qr svg", { timeout: 20000 });
const sit = await pg.textContent("#c-nuvem-sit");
conferir(/Ligado · loja Expresso Teste/.test(sit), "Ligar e enviar: " + sit);
conferir((await pg.textContent("#c-link")).includes("#loja=11111111"), "link do celular com a loja");
conferir((await pg.getAttribute("#lk-whats", "href")).startsWith("https://wa.me/?text="), "botão do WhatsApp");
await pg.locator("#c-celular").scrollIntoViewIfNeeded(); await pg.locator("#bt-nuvem-ligar").locator("xpath=../..").screenshot({ path: "/tmp/nuvem-config.png" });
await pg.click("#bt-icone-app"); await pg.waitForTimeout(400);
conferir(/instalado no Windows/.test(await pg.textContent("#c-icone-sit")), "ícone fora do Windows: explica");
await pg.click("#bt-nuvem-desligar"); await pg.waitForTimeout(300);
conferir(!dados.config().nuvemAtiva && (await pg.textContent("#c-nuvem-sit")).includes("Desligado"), "Desligar funciona");
conferir(!errosTela.length, "tela sem erros " + errosTela.join(" | "));

await nav.close(); servidor.parar(); servico.parar();

srv.close(); db.close();
console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
