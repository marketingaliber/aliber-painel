// Leitura das vendas do PDV+ (Aliber Sistema). SOMENTE LEITURA.
//
// O banco do PDV+ está em uso enquanto o caixa trabalha. Para nunca atrapalhar:
//  - copiamos o navi_db.db (e o -wal, onde ficam as últimas vendas ainda não
//    passadas para o arquivo principal) para uma pasta temporária e lemos a CÓPIA.
//    O original nunca é aberto.
//  - só copiamos de novo quando o banco ou o -wal mudam (data/tamanho).
// Regras iguais às do Aliber Faturador e do Aliber Financeiro:
//  - venda válida = finalizada, não cancelada, não apagada
//  - venda sem itens = recebimento de crediário (fica fora das vendas)
//  - troco sai do dinheiro
//  - faturada = nota (NFC-e/NF-e) autorizada em produção; contingência/pendente
//    conta como faturada, com aviso
// As colunas são descobertas na hora (PRAGMA): versões do PDV+ diferem.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const RELATIVO = path.join(".dart_tool", "sqflite_common_ffi", "databases", "navi_db.db");
const existe = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// Aceita a pasta do sistema (C:\PDV+, C:\Aliber Sistema...), a pasta "databases"
// ou o próprio arquivo navi_db.db. Também olha uma subpasta abaixo.
export function caminhoBanco(entrada) {
  const e = String(entrada || "").trim().replace(/^"|"$/g, "");
  if (!e) return "";
  if (/\.db$/i.test(e)) return e;
  const tentativas = [path.join(e, RELATIVO), path.join(e, "navi_db.db")];
  for (const t of tentativas) if (existe(t)) return t;
  try {
    for (const d of fs.readdirSync(e, { withFileTypes: true })) {
      if (d.isDirectory() && existe(path.join(e, d.name, RELATIVO))) return path.join(e, d.name, RELATIVO);
    }
  } catch {}
  return tentativas[0];
}

// Procura o banco do PDV+ / Aliber Sistema nos lugares comuns (igual ao Aliber Print).
export function procurarBancos() {
  const achados = new Map();
  const anotar = (banco) => {
    try {
      const st = fs.statSync(banco);
      if (!st.isFile() || achados.has(banco.toLowerCase())) return;
      const pasta = banco.endsWith(RELATIVO) ? banco.slice(0, -RELATIVO.length).replace(/[\\/]$/, "") : path.dirname(banco);
      achados.set(banco.toLowerCase(), { pasta, banco, tamanho: st.size, modificado: st.mtimeMs });
    } catch {}
  };
  const filhos = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)); } catch { return []; } };
  const raizes = [];
  if (process.platform === "win32") {
    for (const letra of "CDEFGH") {
      const r = letra + ":\\";
      if (!fs.existsSync(r)) continue;
      raizes.push(r, path.join(r, "Program Files"), path.join(r, "Program Files (x86)"), path.join(r, "ProgramData"));
    }
    for (const v of ["LOCALAPPDATA", "APPDATA", "USERPROFILE"]) if (process.env[v]) raizes.push(process.env[v]);
    if (process.env.USERPROFILE) raizes.push(path.join(process.env.USERPROFILE, "Documents"), path.join(process.env.USERPROFILE, "Desktop"));
  } else {
    raizes.push(os.homedir(), "/opt");
  }
  for (const r of raizes) {
    for (const f of filhos(r)) {
      anotar(path.join(f, RELATIVO));
      if (/pdv|aliber|navi|sistema|vendas|delivery/i.test(path.basename(f))) for (const g of filhos(f)) anotar(path.join(g, RELATIVO));
    }
  }
  return [...achados.values()].sort((a, b) => b.modificado - a.modificado);
}

// "impressão digital" do banco: muda quando entra venda nova
export function marca(banco) {
  const p = [];
  for (const suf of ["", "-wal"]) {
    try { const st = fs.statSync(banco + suf); p.push(st.size + ":" + Math.round(st.mtimeMs)); } catch { p.push("-"); }
  }
  return p.join("|");
}

let sqlite = null;
async function abrir(arquivo) {
  if (!sqlite) {
    const avisar = process.emitWarning;
    process.emitWarning = () => {};                       // esconde o aviso "experimental"
    try { sqlite = await import("node:sqlite"); } finally { process.emitWarning = avisar; }
  }
  return new sqlite.DatabaseSync(arquivo);
}

function copiar(origem) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aliber-painel-"));
  const destino = path.join(dir, "navi_db.db");
  fs.copyFileSync(origem, destino);
  if (existe(origem + "-wal")) fs.copyFileSync(origem + "-wal", destino + "-wal");
  return { dir, destino };
}

const colunas = (db, t) => { try { return new Set(db.prepare(`pragma table_info("${t}")`).all().map((c) => c.name)); } catch { return new Set(); } };

export function lerDoBanco(db) {
  const cv = colunas(db, "venda"), cn = colunas(db, "nota_fiscal"), ci = colunas(db, "venda_item"),
        cp = colunas(db, "produto"), cf = colunas(db, "venda_forma_pagamento");
  if (!cv.has("id_venda") || !cf.has("forma_pagamento")) throw new Error("Esse arquivo não parece ser o banco do PDV+ (não achei as tabelas de vendas).");
  const V = (c, def = "0") => (cv.has(c) ? `v.${c}` : def);
  const N = (c, def = "null") => (cn.has(c) ? `n.${c}` : def);
  const temNota = cn.has("id_nota_fiscal") && cv.has("id_nota_fiscal");

  const vendas = db.prepare(`
    select v.id_venda as id, ${V("codigo_dispositivo")} as disp, ${V("codigo_venda")} as cod,
           coalesce(${V("data_hora_finalizada", "null")}, v.data_hora_criado) as dt, ${V("data_hora_finalizada", "null")} as fin,
           coalesce(${V("tipo_venda", "1")},1) as tipo, coalesce(${V("cancelada_pelo_usuario")},0) as canc, ${V("data_hora_deletado", "null")} as del,
           coalesce(${V("valor_total")},0) as total, coalesce(${V("valor_total_liquido_itens")},0) as itens,
           coalesce(${V("delivery_taxa_valor")},0) as entrega, coalesce(${V("valor_total_taxas_servico")},0) as servico,
           coalesce(${V("valor_total_acrescimos")},0) as acresc, coalesce(${V("desconto_reais")},0) as descv, coalesce(${V("valor_troco")},0) as troco,
           ${temNota ? "v.id_nota_fiscal" : "null"} as idn,
           ${temNota ? N("situacao") : "null"} as sit, ${temNota ? N("is_pendente", "0") : "0"} as pend, ${temNota ? N("is_offline", "0") : "0"} as off,
           ${temNota ? N("is_ambiente_producao", "1") : "1"} as prod, ${temNota ? N("modelo") : "null"} as modelo, ${temNota ? N("numero") : "null"} as numnota
      from venda v ${temNota ? "left join nota_fiscal n on n.id_nota_fiscal = v.id_nota_fiscal" : ""}
     where ${cv.has("data_hora_deletado") ? "v.data_hora_deletado is null or " : ""} coalesce(${V("cancelada_pelo_usuario")},0)=1`).all();

  const pags = new Map();
  const vf = (c) => (cf.has(c) ? `p.${c}` : "0");
  for (const r of db.prepare(`select p.id_venda as id, p.forma_pagamento as f, coalesce(p.valor,0) as v from venda_forma_pagamento p
        where ${cf.has("data_hora_deletado") ? "p.data_hora_deletado is null" : "1"} and coalesce(${vf("pagamento_cancelado_pelo_usuario")},0)=0`).all()) {
    if (!pags.has(r.id)) pags.set(r.id, []);
    pags.get(r.id).push([Number(r.f), Number(r.v)]);
  }

  const vi = (c) => (ci.has(c) ? `i.${c}` : null);
  const valorItem = vi("valor_total_liquido") || vi("valor_total") || vi("valor") ||
    (vi("valor_unitario") ? "i.valor_unitario*coalesce(i.qtd,0)" : vi("preco_venda") ? "i.preco_venda*coalesce(i.qtd,0)" : "0");
  const nomeProd = cp.has("nome") ? "p.nome" : cp.has("descricao") ? "p.descricao" : "null";
  const nomeItem = ci.has("descricao") ? "i.descricao" : ci.has("nome") ? "i.nome" : "null";
  const filtroItem = `${ci.has("data_hora_deletado") ? "i.data_hora_deletado is null" : "1"} and coalesce(${vi("cancelado") || "0"},0)=0`;
  const itensVenda = new Map();
  if (ci.has("id_venda")) {
    for (const r of db.prepare(`select i.id_venda as id, count(*) as n,
          coalesce(sum(coalesce(${vi("preco_custo_unitario") || "0"},0)*coalesce(${vi("qtd") || "1"},0)),0) as custo
          from venda_item i where ${filtroItem} group by i.id_venda`).all()) itensVenda.set(r.id, [r.n, r.custo]);
  }
  const prodVenda = [];
  const temProduto = cp.has("id_produto") && ci.has("id_produto");
  if (ci.has("id_venda")) {
    for (const r of db.prepare(`select i.id_venda as id, coalesce(${temProduto ? nomeProd : "null"}, ${nomeItem}, 'Produto ' || coalesce(${vi("id_produto") || "'?'"},'?')) as nome,
          sum(coalesce(${vi("qtd") || "1"},0)) as qtd, sum(coalesce(${valorItem},0)) as valor
          from venda_item i ${temProduto ? "left join produto p on p.id_produto = i.id_produto" : ""}
          where ${filtroItem} group by i.id_venda, 2`).all()) prodVenda.push(r);
  }

  let empresa = "";
  try {
    const ce = colunas(db, "dados_empresa");
    const nome = ce.has("nome") ? "coalesce(nullif(nome,''), razao_social)" : "razao_social";
    const e = db.prepare(`select ${nome} as n from dados_empresa ${ce.has("data_hora_deletado") ? "where data_hora_deletado is null" : ""} limit 1`).get();
    empresa = e?.n || "";
  } catch {}

  const lista = [];
  for (const r of vendas) {
    if (!r.dt) continue;
    const [nItens, custo] = itensVenda.get(r.id) || [0, 0];
    let st = "sem";
    if (r.idn && r.sit != null) {
      if (Number(r.prod) === 0) st = "teste";
      else if (Number(r.sit) === 3) st = "cancelada";
      else if (Number(r.sit) === 1) st = (Number(r.pend) || Number(r.off)) ? "contingencia" : "autorizada";
      else st = "erro";
    } else if (r.idn) st = "erro";
    let tr = Number(r.troco) || 0;
    const pg = (pags.get(r.id) || []).map(([f, v]) => { if (f === 0 && tr > 0) { const t = Math.min(tr, v); v -= t; tr -= t; } return [f, Math.round(v * 100) / 100]; });
    const dt = String(r.dt);
    lista.push({
      id: String(r.id), num: String(r.disp || 0).padStart(3, "0") + "." + (r.cod ?? ""), caixa: String(r.disp ?? 0).padStart(3, "0"),
      dia: dt.slice(0, 10), hora: Number(dt.slice(11, 13)) || 0, dt: dt.slice(0, 16).replace("T", " "),
      tipo: Number(r.tipo) || 1, cancelada: !!Number(r.canc), apagada: !!r.del, aberta: !r.fin,
      receb: nItens === 0 || Number(r.itens) <= 0,
      total: Number(r.total), itens: Number(r.itens), entrega: Number(r.entrega), servico: Number(r.servico),
      acresc: Number(r.acresc), desconto: Number(r.descv), custo: Math.round(Number(custo) * 100) / 100,
      st, fat: st === "autorizada" || st === "contingencia", modelo: r.modelo ? String(r.modelo) : "", pags: pg,
    });
  }
  const porId = new Map(lista.map((v) => [v.id, v]));
  const produtos = [];
  for (const r of prodVenda) { const v = porId.get(String(r.id)); if (v) produtos.push([v.id, String(r.nome), Number(r.qtd), Number(r.valor)]); }
  return { empresa, vendas: lista, produtos };
}

// Lê o banco inteiro (pela cópia). Tenta 3 vezes se pegar uma gravação no meio.
export async function lerVendas(entrada) {
  const origem = caminhoBanco(entrada);
  if (!origem || !existe(origem)) {
    const e = new Error(origem ? `Não encontrei o banco do PDV+ em ${origem}.` : "A pasta do PDV+ ainda não foi configurada.");
    e.semBanco = true;
    throw e;
  }
  let ultimo = null;
  for (let t = 0; t < 3; t++) {
    let copia = null, db = null;
    try {
      const antes = marca(origem);
      copia = copiar(origem);
      db = await abrir(copia.destino);
      const dados = lerDoBanco(db);
      return { ...dados, banco: origem, marca: antes, lidoEm: new Date().toISOString() };
    } catch (e) {
      ultimo = e;
      if (/não parece ser o banco/.test(e.message)) break;
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      try { db?.close(); } catch {}
      if (copia) fs.rm(copia.dir, { recursive: true, force: true }, () => {});
    }
  }
  throw new Error("Não consegui ler o banco do PDV+: " + (ultimo?.message || "erro desconhecido"));
}
