// Mantém as vendas do PDV+ na memória e confere de tempos em tempos se o banco
// mudou (venda nova, nota emitida, cancelamento). Só relê quando muda.
import * as dados from "./dados.js";
import { caminhoBanco, lerVendas, marca, procurarBancos } from "./leitura.js";
import * as nuvem from "./nuvem.js";

const estado = {
  dados: null,          // { empresa, vendas, produtos, banco, marca, lidoEm }
  versao: 0,            // sobe a cada leitura nova: a tela compara e busca de novo
  erro: null,
  lendo: false,
  conferidoEm: null,
};
let timer = null;

export const atual = () => estado;

export async function ler(forcar = false) {
  if (estado.lendo) return estado;
  const c = dados.config();
  // primeira vez sem pasta: procura sozinho e guarda o banco mais recente
  if (!c.pastaPdv) {
    const achados = procurarBancos();
    if (achados.length) dados.salvarConfig({ pastaPdv: achados[0].pasta });
  }
  const banco = caminhoBanco(dados.config().pastaPdv);
  estado.conferidoEm = new Date().toISOString();
  if (!forcar && estado.dados && estado.dados.banco === banco && marca(banco) === estado.dados.marca) return estado;
  estado.lendo = true;
  try {
    const t0 = Date.now();
    estado.dados = await lerVendas(dados.config().pastaPdv);
    estado.dados.ms = Date.now() - t0;
    estado.erro = null;
    estado.versao++;
  } catch (e) {
    estado.erro = e.message;
    if (e.semBanco) { estado.dados = null; estado.versao++; }
  } finally {
    estado.lendo = false;
  }
  return estado;
}

let versaoApp = "";
export async function enviarNuvem(forcar = false) {
  return nuvem.sincronizar(estado.dados, { versaoApp, forcar });
}
export function iniciar(opcoes = {}) {
  versaoApp = opcoes.versao || "";
  const volta = async () => {
    try { await ler(); } catch {}
    try { await enviarNuvem(); } catch {}
    timer = setTimeout(volta, (dados.config().intervaloS || 20) * 1000);
  };
  volta();
}
export function parar() { clearTimeout(timer); }

// vendas de um período (a tela faz as contas)
export function periodo(ini, fim) {
  const d = estado.dados;
  if (!d) return null;
  const vendas = d.vendas.filter((v) => v.dia >= ini && v.dia <= fim);
  const ids = new Set(vendas.map((v) => v.id));
  const validos = d.vendas.filter((v) => !v.apagada && !v.cancelada).map((v) => v.dia);
  let ultima = null; for (const x of validos) if (!ultima || x > ultima) ultima = x;
  return {
    empresa: d.empresa, lidoEm: d.lidoEm, ultima,
    caixas: [...new Set(d.vendas.map((v) => v.caixa))].sort(),
    vendas, produtos: d.produtos.filter((p) => ids.has(p[0])),
    nomesFormas: dados.config().nomesFormas || {},
  };
}
