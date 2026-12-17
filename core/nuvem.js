// Painel online: manda as vendas desta loja para o Supabase (projeto aliber-painel).
//  - Só vendas do ano atual + o anterior (o que o painel online guarda).
//  - Só o que é novo ou mudou desde o último envio (nota emitida, cancelamento...):
//    guardamos uma "impressão digital" de cada venda enviada em nuvem-estado.json.
//  - Sem internet: nada se perde; tenta de novo no próximo ciclo (espera cresce até 5 min).
//  - A cada 5 min manda um "sinal de vida" mesmo sem venda nova (a Aliber vê a loja online).
// O código da loja (ALB-...) é a credencial; ele é gerado no painel online pela Aliber.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as dados from "./dados.js";

export const SUPABASE = {
  url: "https://xxtixolgcabdrbkzrzqu.supabase.co",
  chave: "sb_publishable_N-Vh8SusLVwMxwzMxT8e4Q_I5I6akYo",   // chave pública (só chama a função receber_vendas)
};
export const PAINEL_ONLINE = "https://marketingaliber.github.io/aliber-painel/";
const LOTE = 500;
const SINAL_DE_VIDA_MS = 5 * 60 * 1000;

let buscar = (...a) => fetch(...a);
export function usarFetch(fn) { buscar = fn; }

const estado = { enviando: false, ultimoEnvio: null, ultimoErro: null, pendentes: 0, enviadas: 0, total: 0, proximaTentativa: 0, espera: 0, lojaId: null, lojaNome: null };
export function situacao() {
  const c = dados.config();
  if (c.nuvemCodigo && !estado.lojaId) {          // depois de reabrir o app: a loja fica guardada no nuvem-estado.json
    try { const st = lerEstado(c.nuvemCodigo); estado.lojaId = st.lojaId || null; estado.lojaNome = st.lojaNome || null; estado.ultimoEnvio ||= st.ultimoEnvio || null; } catch {}
  }
  return { ...estado, ativa: !!c.nuvemAtiva, temCodigo: !!c.nuvemCodigo,
    painelOnline: PAINEL_ONLINE, linkCelular: estado.lojaId ? `${PAINEL_ONLINE}#loja=${estado.lojaId}` : PAINEL_ONLINE };
}

const arqEstado = () => path.join(dados.pastaDados(), "nuvem-estado.json");
const hashCodigo = (c) => crypto.createHash("sha256").update(String(c || "").trim().toUpperCase()).digest("hex").slice(0, 16);
function lerEstado(codigo) {
  try {
    const e = JSON.parse(fs.readFileSync(arqEstado(), "utf8"));
    if (e.loja === hashCodigo(codigo)) return e;
  } catch {}
  return { loja: hashCodigo(codigo), enviados: {} };     // código novo = manda tudo de novo
}
function gravarEstado(e) {
  const alvo = arqEstado(), tmp = alvo + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(e));
  fs.renameSync(tmp, alvo);
}

export function inicioJanela(hoje = new Date()) { return `${hoje.getFullYear() - 1}-01-01`; }

// vendas no formato da tabela "vendas" do Supabase (com os produtos dentro)
export function montarLinhas(d, ini) {
  const prods = new Map();
  for (const [id, nome, qtd, valor] of d.produtos) {
    if (!prods.has(id)) prods.set(id, []);
    prods.get(id).push([nome, Math.round(qtd * 1000) / 1000, Math.round(valor * 100) / 100]);
  }
  return d.vendas.filter((v) => v.dia >= ini).map((v) => ({
    id: v.id, dia: v.dia, hora: v.hora, dt: v.dt, num: v.num, caixa: v.caixa, tipo: v.tipo,
    cancelada: v.cancelada, apagada: v.apagada, aberta: v.aberta, receb: v.receb,
    total: v.total, itens: v.itens, entrega: v.entrega, servico: v.servico, acresc: v.acresc, desconto: v.desconto, custo: v.custo,
    st: v.st, fat: v.fat, modelo: v.modelo, pags: v.pags, prods: prods.get(v.id) || [],
  }));
}
const digital = (linha) => crypto.createHash("sha1").update(JSON.stringify(linha)).digest("base64").slice(0, 12);

async function chamar(codigo, corpo) {
  const r = await buscar(`${SUPABASE.url}/rest/v1/rpc/receber_vendas`, {
    method: "POST",
    headers: { apikey: SUPABASE.chave, Authorization: `Bearer ${SUPABASE.chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_codigo: codigo, p: corpo }),
    signal: AbortSignal.timeout(60000),
  });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  if (!r.ok) throw new Error(j?.message || j?.erro || `O servidor respondeu ${r.status}.`);
  return j;
}

// Chamado depois de cada leitura do banco (e de tempos em tempos). d = dados lidos do PDV+.
export async function sincronizar(d, extra = {}) {
  const c = dados.config();
  if (!c.nuvemAtiva || !c.nuvemCodigo) return situacao();
  if (!d) {
    if (extra.forcar) estado.ultimoErro = "Ainda não consegui ler o banco do PDV+: confira a pasta do PDV+ em Configurações.";
    return situacao();
  }
  if (estado.enviando) return situacao();
  if (Date.now() < estado.proximaTentativa && !extra.forcar) return situacao();
  estado.enviando = true;
  try {
    const st = lerEstado(c.nuvemCodigo);
    const linhas = montarLinhas(d, inicioJanela());
    const atuais = new Set(d.vendas.map((v) => v.id));
    const mudou = linhas.filter((l) => st.enviados[l.id] !== digital(l));
    // sumiram do banco do PDV+ (não só saíram da janela de datas)
    const removidas = Object.keys(st.enviados).filter((id) => !atuais.has(id));
    estado.total = linhas.length;
    estado.pendentes = mudou.length + removidas.length;
    let ultima = null; for (const v of d.vendas) if (!v.apagada && !v.cancelada && (!ultima || v.dia > ultima)) ultima = v.dia;
    const base = { empresa: d.empresa || "", versaoApp: extra.versaoApp || "", nomesFormas: c.nomesFormas || {}, ultimaVenda: ultima };

    const sinalVencido = !st.ultimoEnvio || Date.now() - Date.parse(st.ultimoEnvio) > SINAL_DE_VIDA_MS;
    if (!mudou.length && !removidas.length && !sinalVencido && !extra.forcar) return situacao();

    let primeiro = true;
    for (let i = 0; i < Math.max(mudou.length, 1); i += LOTE) {
      const lote = mudou.slice(i, i + LOTE);
      const resp = await chamar(c.nuvemCodigo, { ...base, vendas: lote, removidas: primeiro ? removidas : [] });
      if (resp?.loja) { st.lojaId = estado.lojaId = resp.loja; st.lojaNome = estado.lojaNome = resp.nome || null; }
      for (const l of lote) st.enviados[l.id] = digital(l);
      if (primeiro) for (const id of removidas) delete st.enviados[id];
      primeiro = false;
      // vendas que saíram da janela (ano retrasado) não precisam mais ser lembradas
      st.ultimoEnvio = new Date().toISOString();
      gravarEstado(st);                         // progresso salvo a cada lote: se cair no meio, continua de onde parou
      estado.enviadas += lote.length;
      estado.pendentes = Math.max(0, estado.pendentes - lote.length - (i === 0 ? removidas.length : 0));
    }
    const janela = new Set(linhas.map((l) => l.id));
    let limpou = false;
    for (const id of Object.keys(st.enviados)) if (!janela.has(id)) { delete st.enviados[id]; limpou = true; }
    if (limpou) gravarEstado(st);
    estado.ultimoEnvio = st.ultimoEnvio;
    estado.ultimoErro = null; estado.espera = 0; estado.proximaTentativa = 0; estado.pendentes = 0;
  } catch (e) {
    const msg = String(e?.message || e);
    estado.ultimoErro = /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|timeout|aborted|network/i.test(msg)
      ? "Sem conexão com a internet (as vendas ficam guardadas e vão quando a conexão voltar)." : msg;
    estado.espera = Math.min(300000, (estado.espera || 15000) * 2);
    estado.proximaTentativa = Date.now() + estado.espera;
  } finally {
    estado.enviando = false;
  }
  return situacao();
}

// troca de código / desligar: recomeça do zero na próxima vez
export function esquecer() {
  try { fs.rmSync(arqEstado(), { force: true }); } catch {}
  Object.assign(estado, { ultimoEnvio: null, ultimoErro: null, pendentes: 0, enviadas: 0, proximaTentativa: 0, espera: 0, lojaId: null, lojaNome: null });
}
