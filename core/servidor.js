// Servidor do painel: a janela do app e os celulares da loja abrem a mesma página.
//  - Neste computador (127.0.0.1): tudo liberado, inclusive Configurações.
//  - Pela rede: só com o acesso ligado e a senha (sessão de 90 dias por aparelho).
//    Configurações e área do técnico NUNCA pela rede.
import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as dados from "./dados.js";
import * as servico from "./servico.js";
import * as nuvem from "./nuvem.js";
import { procurarBancos, caminhoBanco } from "./leitura.js";
import { entrar as entrarTecnico, conferir as conferirTecnico } from "./tecnico.js";

const PANEL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "panel");
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const ARQUIVOS = new Set(["painel.html", "painel.js", "painel.css", "qrcode.js", "logo.png", "icone.png", "fontes/poppins-latin-500-normal.woff2", "fontes/poppins-latin-600-normal.woff2", "fontes/poppins-latin-700-normal.woff2", "fontes/poppins-latin-400-normal.woff2"]);

let servidor = null, ganchos = {}, versaoApp = "0.0.0";

const ehLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
const cookie = (req, nome) => (String(req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(nome + "=")) || "").slice(nome.length + 1);

export function enderecosRede(porta) {
  const out = [];
  for (const [nome, lista] of Object.entries(os.networkInterfaces())) {
    for (const i of lista || []) if (i.family === "IPv4" && !i.internal) out.push({ placa: nome, url: `http://${i.address}:${porta}` });
  }
  return out;
}

function corpo(req) {
  return new Promise((resolve, reject) => {
    let t = "";
    req.on("data", (c) => { t += c; if (t.length > 64 * 1024) { reject(new Error("Pedido grande demais.")); req.destroy(); } });
    req.on("end", () => { try { resolve(t ? JSON.parse(t) : {}); } catch { reject(new Error("Pedido inválido.")); } });
  });
}

async function atender(req, res) {
  const url = new URL(req.url, "http://x");
  const p = decodeURIComponent(url.pathname);
  const local = ehLocal(req);
  const json = (cod, obj, extra = {}) => { res.writeHead(cod, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }); res.end(JSON.stringify(obj)); };
  const sec = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };

  // arquivos da tela (públicos: não têm dados)
  if (req.method === "GET" && (p === "/" || ARQUIVOS.has(p.slice(1)))) {
    const arq = p === "/" ? "painel.html" : p.slice(1);
    try {
      const b = fs.readFileSync(path.join(PANEL, arq));
      res.writeHead(200, { "Content-Type": TIPOS[path.extname(arq)] || "application/octet-stream", "Cache-Control": "no-cache", ...sec });
      return res.end(b);
    } catch { return json(404, { erro: "Não encontrado." }); }
  }
  if (!p.startsWith("/api/")) return json(404, { erro: "Não encontrado." });

  // pedidos que mudam algo exigem o cabeçalho próprio (um site qualquer não consegue mandar)
  if (req.method !== "GET" && req.headers["x-aliber"] !== "1") return json(403, { erro: "Pedido recusado." });

  if (p === "/api/entrar" && req.method === "POST") {
    try {
      const { senha } = await corpo(req);
      const s = dados.entrarRede(senha);
      return json(200, { ok: true }, { "Set-Cookie": `aliber_painel=${s.token}; Max-Age=${s.dias * 86400}; Path=/; HttpOnly; SameSite=Strict` });
    } catch (e) { return json(401, { erro: e.message }); }
  }

  const liberado = local || dados.sessaoValida(cookie(req, "aliber_painel"));
  if (!liberado) {
    const c = dados.config();
    return json(401, { erro: c.acessoRede ? "Digite a senha de acesso." : "O acesso pela rede está desligado. Ligue em Configurações, no computador do PDV+.", precisaSenha: !!c.acessoRede });
  }

  const e = servico.atual();
  if (p === "/api/estado") {
    return json(200, {
      local, versao: e.versao, erro: e.erro, lidoEm: e.dados?.lidoEm || null, conferidoEm: e.conferidoEm,
      empresa: e.dados?.empresa || "", temDados: !!e.dados, versaoApp, hoje: hojeIso(),
      ...(local ? { banco: e.dados?.banco || caminhoBanco(dados.config().pastaPdv), msLeitura: e.dados?.ms } : {}),
    });
  }
  if (p === "/api/dados") {
    const ini = url.searchParams.get("ini"), fim = url.searchParams.get("fim");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ini || "") || !/^\d{4}-\d{2}-\d{2}$/.test(fim || "")) return json(400, { erro: "Período inválido." });
    const r = servico.periodo(ini, fim);
    if (!r) return json(503, { erro: e.erro || "Ainda lendo o banco do PDV+…" });
    return json(200, { ...r, versao: e.versao, hoje: hojeIso() });
  }

  // daqui para baixo: só neste computador
  if (!local) return json(403, { erro: "Disponível só no computador do PDV+." });
  try {
    if (p === "/api/config" && req.method === "GET") return json(200, { config: dados.configPublica(), rede: enderecosRede(porta()), pastaDados: dados.pastaDados(), versaoApp, nuvem: nuvem.situacao(), painelOnline: nuvem.PAINEL_ONLINE });
    if (p === "/api/config" && req.method === "POST") {
      const antes = dados.config();
      const c = dados.salvarConfig(await corpo(req));
      const depois = dados.config();
      if (depois.nuvemCodigo !== antes.nuvemCodigo) nuvem.esquecer();
      if (depois.nuvemAtiva && (depois.nuvemCodigo !== antes.nuvemCodigo || !antes.nuvemAtiva)) servico.enviarNuvem(true).catch(() => {});
      if (c.pastaPdv !== antes.pastaPdv) servico.ler(true);
      if (c.iniciarComWindows !== antes.iniciarComWindows) ganchos.iniciarComWindows?.(c.iniciarComWindows);
      if (c.porta !== antes.porta) setTimeout(() => reiniciar(), 300);
      return json(200, { config: c, rede: enderecosRede(c.porta !== antes.porta ? c.porta : porta()) });
    }
    if (p === "/api/nuvem") return json(200, nuvem.situacao());
    if (p === "/api/nuvem/enviar" && req.method === "POST") return json(200, await servico.enviarNuvem(true));
    // liga/desliga o painel online sozinho (não depende do resto das Configurações) e já envia
    if (p === "/api/nuvem/ligar" && req.method === "POST") {
      const { codigo, ativa } = await corpo(req);
      const antes = dados.config();
      const novo = { nuvemAtiva: !!ativa };
      if (codigo && String(codigo).trim()) novo.nuvemCodigo = String(codigo);
      dados.salvarConfig(novo);
      if (dados.config().nuvemCodigo !== antes.nuvemCodigo) nuvem.esquecer();
      if (!ativa) return json(200, nuvem.situacao());
      if (!servico.atual().dados) await servico.ler();
      return json(200, await servico.enviarNuvem(true));
    }
    if (p === "/api/atalho" && req.method === "POST") {
      const { tipo } = await corpo(req);
      if (!["app", "online"].includes(tipo)) throw new Error("Tipo de ícone inválido.");
      if (!ganchos.criarAtalho) throw new Error("Os ícones só podem ser criados no Aliber Painel instalado no Windows.");
      return json(200, { arquivo: await ganchos.criarAtalho(tipo, nuvem.situacao().linkCelular) });
    }
    if (p === "/api/procurar") return json(200, { bancos: procurarBancos() });
    if (p === "/api/ler-agora" && req.method === "POST") { await servico.ler(true); return json(200, { ok: true }); }
    if (p === "/api/escolher-pasta" && req.method === "POST") return json(200, { pasta: await ganchos.escolherPasta?.() || null });
    if (p === "/api/tecnico/entrar" && req.method === "POST") return json(200, { chave: entrarTecnico((await corpo(req)).senha) });
    if (p === "/api/versoes" && req.method === "POST") {
      const { chave } = await corpo(req); conferirTecnico(chave);
      return json(200, await ganchos.listarVersoes());
    }
    if (p === "/api/versoes/instalar" && req.method === "POST") {
      const { chave, versao } = await corpo(req); conferirTecnico(chave);
      if (!/^\d+\.\d+\.\d+$/.test(String(versao))) throw new Error("Versão inválida.");
      ganchos.instalarVersao(String(versao));
      return json(200, { ok: true });
    }
    if (p === "/api/versoes/estado") return json(200, ganchos.estadoAtualizacao?.() || { estado: "parado" });
  } catch (err) { return json(400, { erro: err.message }); }
  return json(404, { erro: "Não encontrado." });
}

function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function iniciar(opcoes = {}) {
  ganchos = opcoes.ganchos || {};
  versaoApp = opcoes.versao || versaoApp;
  const base = dados.config().porta;
  // porta ocupada por outro programa: tenta as 9 seguintes (a tela mostra a porta real)
  const tentar = (porta) => new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => atender(req, res).catch((e) => { try { res.writeHead(500); res.end(JSON.stringify({ erro: e.message })); } catch {} }));
    s.once("error", (e) => {
      if (e.code === "EADDRINUSE" && porta < base + 9) return resolve(tentar(porta + 1));
      reject(e.code === "EADDRINUSE" ? new Error(`As portas ${base} a ${porta} estão em uso por outros programas.`) : e);
    });
    s.listen(porta, "0.0.0.0", () => { servidor = s; resolve(porta); });
  });
  return tentar(base);
}

export const porta = () => servidor?.address()?.port;

function reiniciar() {
  const s = servidor;
  if (!s) return;
  s.close(() => iniciar({ ganchos, versao: versaoApp }).then((pt) => ganchos.portaMudou?.(pt)).catch((e) => ganchos.erroServidor?.(e)));
  s.closeAllConnections?.();
}
export function parar() { servidor?.close(); servidor?.closeAllConnections?.(); }
