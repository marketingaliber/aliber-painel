// Configuração do Aliber Painel, em JSON na pasta de dados (%APPDATA%\Aliber Painel).
// Gravação segura: escreve num arquivo novo e troca; guarda a cópia anterior (.bak).
// Nunca apaga dados do cliente.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

let pasta = null;
export function iniciar(p) { pasta = p; fs.mkdirSync(pasta, { recursive: true }); }
export const pastaDados = () => pasta;

export const CONFIG_PADRAO = {
  pastaPdv: "",              // pasta do sistema (C:\PDV+) ou o navi_db.db
  porta: 8790,               // 8787 é do Aliber PDV, 9100-9199 do Aliber Print, 7070 do AnyDesk
  intervaloS: 20,            // de quanto em quanto tempo confere se entrou venda nova
  acessoRede: false,         // celular / outros computadores da loja (precisa de senha)
  senhaRede: null,           // { sal, hash } da senha de acesso pela rede
  nomesFormas: {},           // nomes próprios das formas 5, 6, 7... (ex.: "Vale alimentação")
  iniciarComWindows: true,
  nuvemAtiva: false,         // painel online (Supabase)
  nuvemCodigo: "",           // código da loja (ALB-...), gerado no painel online pela Aliber
};

function ler(nome, padrao) {
  for (const arq of [nome, nome + ".bak"]) {
    try { return JSON.parse(fs.readFileSync(path.join(pasta, arq), "utf8")); } catch {}
  }
  return structuredClone(padrao);
}
function gravar(nome, valor) {
  const alvo = path.join(pasta, nome);
  const tmp = alvo + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(valor, null, 2));
  if (fs.existsSync(alvo)) { try { fs.copyFileSync(alvo, alvo + ".bak"); } catch {} }
  fs.renameSync(tmp, alvo);
}

export function config() { return { ...structuredClone(CONFIG_PADRAO), ...ler("config.json", {}) }; }

// o que a tela pode ver (sem o hash da senha)
export function configPublica() {
  const c = config();
  const cod = String(c.nuvemCodigo || "");
  return { ...c, senhaRede: undefined, temSenhaRede: !!c.senhaRede?.hash,
    nuvemCodigo: undefined, nuvemCodigoFim: cod ? cod.slice(0, 4) + "…" + cod.slice(-4) : "" };
}

export function salvarConfig(novo) {
  const c = config();
  const ok = {};
  if (typeof novo.pastaPdv === "string") ok.pastaPdv = novo.pastaPdv.trim().replace(/^"|"$/g, "");
  if (novo.porta != null) {
    const p = Number(novo.porta);
    if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error("Porta inválida (use um número entre 1024 e 65535).");
    ok.porta = p;
  }
  if (novo.intervaloS != null) ok.intervaloS = Math.min(600, Math.max(10, Number(novo.intervaloS) || 20));
  if (typeof novo.iniciarComWindows === "boolean") ok.iniciarComWindows = novo.iniciarComWindows;
  if (novo.nomesFormas && typeof novo.nomesFormas === "object") {
    ok.nomesFormas = {};
    for (const [k, v] of Object.entries(novo.nomesFormas)) if (/^-?\d+$/.test(k) && String(v || "").trim()) ok.nomesFormas[k] = String(v).trim().slice(0, 40);
  }
  if (typeof novo.senhaRedeNova === "string") {
    const s = novo.senhaRedeNova.trim();
    if (s.length < 4) throw new Error("A senha de acesso pela rede precisa ter pelo menos 4 caracteres.");
    const sal = crypto.randomBytes(16).toString("hex");
    ok.senhaRede = { sal, hash: crypto.pbkdf2Sync(s, sal, 60000, 32, "sha256").toString("hex") };
    gravar("sessoes.json", []);           // senha nova: todos os celulares entram de novo
  }
  if (typeof novo.nuvemCodigo === "string" && novo.nuvemCodigo.trim()) {
    const cod = novo.nuvemCodigo.trim().toUpperCase().replace(/\s+/g, "");
    if (!/^ALB-[0-9A-F]{24}$/.test(cod)) throw new Error("Código da loja inválido. Ele começa com ALB- e vem do painel online (Aliber > Lojas).");
    ok.nuvemCodigo = cod;
  }
  if (typeof novo.nuvemAtiva === "boolean") {
    if (novo.nuvemAtiva && !(ok.nuvemCodigo || c.nuvemCodigo)) throw new Error("Cole o código da loja antes de ligar o painel online.");
    ok.nuvemAtiva = novo.nuvemAtiva;
  }
  if (typeof novo.acessoRede === "boolean") {
    if (novo.acessoRede && !(ok.senhaRede || c.senhaRede)) throw new Error("Defina a senha de acesso pela rede antes de ligar o acesso.");
    ok.acessoRede = novo.acessoRede;
  }
  gravar("config.json", { ...c, ...ok });
  return configPublica();
}

// ---------- acesso pela rede (celular): senha -> sessão de 90 dias
const DIAS_SESSAO = 90;
let erros = 0, bloqueadoAte = 0;
const hashSessao = (t) => crypto.createHash("sha256").update(t).digest("hex");

export function entrarRede(senha) {
  if (Date.now() < bloqueadoAte) throw new Error("Muitas tentativas erradas. Aguarde um minuto.");
  const c = config();
  if (!c.acessoRede || !c.senhaRede?.hash) throw new Error("O acesso pela rede está desligado neste computador.");
  const calc = crypto.pbkdf2Sync(String(senha || ""), c.senhaRede.sal, 60000, 32, "sha256");
  if (!crypto.timingSafeEqual(calc, Buffer.from(c.senhaRede.hash, "hex"))) {
    if (++erros >= 5) { bloqueadoAte = Date.now() + 60000; erros = 0; }
    throw new Error("Senha incorreta.");
  }
  erros = 0;
  const token = crypto.randomBytes(24).toString("hex");
  const agora = Date.now();
  const lista = ler("sessoes.json", []).filter((s) => s.ate > agora).slice(-50);
  lista.push({ h: hashSessao(token), ate: agora + DIAS_SESSAO * 864e5 });
  gravar("sessoes.json", lista);
  return { token, dias: DIAS_SESSAO };
}

export function sessaoValida(token) {
  if (!token) return false;
  const c = config();
  if (!c.acessoRede || !c.senhaRede?.hash) return false;
  const h = hashSessao(String(token));
  return ler("sessoes.json", []).some((s) => s.h === h && s.ate > Date.now());
}
