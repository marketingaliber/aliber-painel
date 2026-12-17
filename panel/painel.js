"use strict";
/* ======================================================================
   Aliber Painel — tela. Os dados vêm do programa instalado no computador
   do PDV+ (que lê o banco em modo leitura e avisa quando muda).
   ====================================================================== */
const FORMAS = {"-1":"Sem pagamento registrado",0:"Dinheiro",1:"Cartão de crédito",2:"Crediário",3:"Pix",4:"Cartão de débito",5:"Forma 5",6:"Forma 6",7:"Forma 7"};
const FORMAS_PADRAO = {...FORMAS};
const ORDEM_FORMAS = [0,1,4,3,2,5,6,7,-1];
const TIPOS = {1:"Balcão",2:"Delivery",3:"Mesa / comanda"};
const ST_NOTA = {sem:"Sem nota",autorizada:"Autorizada",contingencia:"Contingência / pendente",cancelada:"Nota cancelada",teste:"Nota de teste (homologação)",erro:"Rejeitada / com erro"};
const $ = s => document.querySelector(s);
const brl = v => (v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const brl0 = v => (v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL",maximumFractionDigits:0});
const int = v => (v||0).toLocaleString("pt-BR");
const pct = (a,b) => b>0 ? a/b*100 : 0;
const pctTxt = p => p.toLocaleString("pt-BR",{maximumFractionDigits:1})+"%";
const esc = s => String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const iso = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const dataBR = s => s ? s.slice(8,10)+"/"+s.slice(5,7)+"/"+s.slice(0,4) : "";
const somaDias = (s,n) => { const d=new Date(s+"T12:00:00"); d.setDate(d.getDate()+n); return iso(d); };
const hora = s => s ? new Date(s).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : "";

let DADOS = null, INFO = {}, ESTADO = {ini:null, fim:null, periodo:"mes", tipo:"", caixa:"", filtroSem:"todas", limite:30};

// De onde vêm os dados: do programa local (padrão) ou do painel online (online.js define window.FONTE antes).
const FONTE = window.FONTE || {
  estado: () => api("/api/estado"),
  dados: (ini, fim) => api(`/api/dados?ini=${ini}&fim=${fim}`),
};

async function api(caminho, corpo){
  const op = corpo === undefined ? {} : {method:"POST", headers:{"Content-Type":"application/json","X-Aliber":"1"}, body:JSON.stringify(corpo)};
  const r = await fetch(caminho, {...op, cache:"no-store", credentials:"same-origin"});
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok){ const e = new Error(j.erro || ("Erro "+r.status)); e.status = r.status; e.precisaSenha = j.precisaSenha; throw e; }
  return j;
}

/* ---------------------------------------------------------------- cálculo do período */
function filtrar(){
  const {ini, fim, tipo, caixa} = ESTADO;
  const ok = v => v.dia >= ini && v.dia <= fim && (!tipo || v.tipo == tipo) && (!caixa || v.caixa === caixa);
  const todas = DADOS.vendas.filter(ok);
  const validas = todas.filter(v => !v.cancelada && !v.apagada && !v.aberta && !v.receb);
  const canceladas = todas.filter(v => v.cancelada && v.total > 0);
  const receb = todas.filter(v => !v.cancelada && !v.apagada && !v.aberta && v.receb);
  return {todas, validas, canceladas, receb};
}

function calcular(){
  const {validas, canceladas, receb} = filtrar();
  const r = {qtd:validas.length, total:0, fatQtd:0, fatTotal:0, conting:0, itens:0, custo:0, desconto:0, entrega:0, servico:0,
             canc:canceladas.length, cancTotal:canceladas.reduce((s,v)=>s+v.total,0),
             recebQtd:receb.length, recebTotal:receb.reduce((s,v)=>s+v.pags.reduce((a,p)=>a+p[1],0),0),
             formas:new Map(), dias:new Map(), horas:Array.from({length:24},()=>({total:0,qtd:0})),
             tipos:new Map(), caixas:new Map(), notas:{}, semNota:[], pagTotal:0};
  for (const v of validas){
    r.total += v.total; r.itens += v.itens; r.custo += v.custo; r.desconto += v.desconto; r.entrega += v.entrega; r.servico += v.servico;
    if (v.fat){ r.fatQtd++; r.fatTotal += v.total; if (v.st === "contingencia") r.conting++; }
    else r.semNota.push(v);
    r.notas[v.st] = (r.notas[v.st]||0) + 1;
    if (v.fat) r.notas["m"+v.modelo] = (r.notas["m"+v.modelo]||0) + 1;
    const pgs = v.pags.length ? v.pags : [[-1, v.total]];
    const vistas = new Set();
    for (const [f, val] of pgs){
      if (!r.formas.has(f)) r.formas.set(f, {qtd:0, total:0, fatQtd:0, fatTotal:0});
      const x = r.formas.get(f);
      x.total += val; if (v.fat) x.fatTotal += val; r.pagTotal += val;
      if (!vistas.has(f)){ vistas.add(f); x.qtd++; if (v.fat) x.fatQtd++; }
    }
    const d = r.dias.get(v.dia) || {fat:0, afat:0, qtd:0, fatQtd:0}; r.dias.set(v.dia, d);
    d.qtd++; if (v.fat){ d.fat += v.total; d.fatQtd++; } else d.afat += v.total;
    r.horas[v.hora].total += v.total; r.horas[v.hora].qtd++;
    for (const [mapa, chave] of [[r.tipos, v.tipo], [r.caixas, v.caixa]]){
      const t = mapa.get(chave) || {qtd:0,total:0,fat:0}; mapa.set(chave, t); t.qtd++; t.total += v.total; if (v.fat) t.fat += v.total;
    }
  }
  const ids = new Set(validas.map(v=>v.id));
  const prods = new Map();
  for (const [v, nome, qtd, valor] of DADOS.produtos){ if (!ids.has(v.id)) continue;
    const p = prods.get(nome) || {qtd:0, valor:0}; prods.set(nome, p); p.qtd += qtd; p.valor += valor; }
  r.produtos = [...prods.entries()].sort((a,b)=>b[1].valor-a[1].valor).slice(0,10);
  r.semNota.sort((a,b)=> b.dt.localeCompare(a.dt));
  return r;
}

/* ---------------------------------------------------------------- desenho */
function classePct(p){ return p >= 95 ? "b" : p >= 70 ? "m" : "r"; }

function desenhar(){
  const r = calcular();
  const pf = pct(r.fatTotal, r.total);
  const lucro = r.itens - r.custo;
  $("#kpis").innerHTML = `
    <div class="kpi destaque"><div class="r">Faturado no período</div><div class="v n">${pctTxt(pf)}</div>
      <div class="d n">${brl(r.fatTotal)} de ${brl(r.total)}</div><div class="medidor"><i style="width:${Math.min(100,pf)}%"></i></div></div>
    <div class="kpi"><div class="r">Vendido</div><div class="v n">${brl(r.total)}</div><div class="d n">${int(r.qtd)} cupons</div></div>
    <div class="kpi"><div class="r">Cupons faturados</div><div class="v n">${int(r.fatQtd)}</div><div class="d n">de ${int(r.qtd)} · ${pctTxt(pct(r.fatQtd,r.qtd))}</div></div>
    <div class="kpi alerta"><div class="r">A faturar</div><div class="v n">${brl(r.total - r.fatTotal)}</div><div class="d n">${int(r.qtd - r.fatQtd)} cupons sem nota</div></div>
    <div class="kpi"><div class="r">Ticket médio</div><div class="v n">${brl(r.qtd ? r.total/r.qtd : 0)}</div>
      <div class="d n">${r.custo > 0 ? "Lucro bruto est. "+brl0(lucro) : int(r.canc)+" canceladas ("+brl0(r.cancTotal)+")"}</div></div>`;

  // tabela das formas de pagamento
  const formas = ORDEM_FORMAS.filter(f => r.formas.has(f)).map(f => [f, r.formas.get(f)]);
  for (const f of r.formas.keys()) if (!ORDEM_FORMAS.includes(f)) formas.push([f, r.formas.get(f)]);
  formas.sort((a,b)=> b[1].total - a[1].total);
  const maxT = Math.max(1, ...formas.map(x=>x[1].total));
  let tot = {qtd:0,total:0,fatQtd:0,fatTotal:0};
  const linhas = formas.map(([f, x]) => {
    tot.total += x.total; tot.fatTotal += x.fatTotal;
    const p = pct(x.fatTotal, x.total), w = x.total / maxT * 100;
    return `<tr><td class="forma">${esc(FORMAS[f] || "Forma "+f)}</td>
      <td class="n" data-rot="Vendido">${brl(x.total)}<span class="mini">${int(x.qtd)} cupons</span></td>
      <td class="n" data-rot="Faturado">${brl(x.fatTotal)}<span class="mini">${int(x.fatQtd)} cupons</span></td>
      <td class="n" data-rot="A faturar">${brl(x.total - x.fatTotal)}<span class="mini">${int(x.qtd - x.fatQtd)} cupons</span></td>
      <td class="n pctc"><span class="pct ${classePct(p)}">${pctTxt(p)}</span></td>
      <td class="barc" style="width:28%"><div class="barra" style="width:${Math.max(w,2)}%" data-dica="${esc(FORMAS[f]||"Forma "+f)}|${brl(x.total)}|${brl(x.fatTotal)}|${brl(x.total-x.fatTotal)}">
        <i class="f" style="width:${p}%"></i><i class="a" style="flex:1"></i></div></td></tr>`;
  }).join("");
  $("#tab-formas").innerHTML = formas.length ? `<thead><tr><th>Forma de pagamento</th><th>Vendido</th><th>Faturado</th><th>A faturar</th><th>% faturado</th><th></th></tr></thead>
    <tbody>${linhas}</tbody><tfoot><tr><td>Total</td><td class="n" data-rot="Vendido">${brl(tot.total)}<span class="mini">${int(r.qtd)} cupons</span></td>
    <td class="n" data-rot="Faturado">${brl(tot.fatTotal)}<span class="mini">${int(r.fatQtd)} cupons</span></td><td class="n" data-rot="A faturar">${brl(tot.total-tot.fatTotal)}<span class="mini">${int(r.qtd-r.fatQtd)} cupons</span></td>
    <td class="n pctc"><span class="pct ${classePct(pct(tot.fatTotal,tot.total))}">${pctTxt(pct(tot.fatTotal,tot.total))}</span></td><td></td></tr></tfoot>`
    : `<tbody><tr><td class="vazio" colspan="6">Nenhuma venda no período.</td></tr></tbody>`;
  const frases = formas.slice(0,4).map(([f,x]) => `<b>${esc(FORMAS[f]||"Forma "+f)}</b>: ${brl0(x.total)} de venda, ${brl0(x.fatTotal)} faturados`);
  let extra = "";
  if (Math.abs(r.pagTotal - r.total) > 0.05) extra += ` Diferença de ${brl(r.pagTotal - r.total)} entre os pagamentos registrados e o total das vendas.`;
  if (r.conting) extra += ` ${int(r.conting)} nota(s) em contingência/pendente contam como faturadas: confira no PDV+ se foram transmitidas.`;
  $("#frase-formas").innerHTML = (frases.length ? frases.join(" · ") + "." : "Sem vendas no período.") +
    " Venda com mais de uma forma aparece em cada uma delas (por isso a soma dos cupons por forma pode passar do total)." + extra;

  desenharDias(r); desenharHoras(r);

  const n = r.notas;
  $("#notas").innerHTML = [
    ["NFC-e autorizadas", n.m65||0, "ok"], ["NF-e autorizadas", n.m55||0, "ok"],
    ["Contingência / pendente", n.contingencia||0, n.contingencia ? "sem" : "ok"], ["Vendas sem nota", n.sem||0, n.sem ? "sem":"ok"],
    ["Notas canceladas", n.cancelada||0, n.cancelada?"bad":"ok"], ["Rejeitadas / com erro", n.erro||0, n.erro?"bad":"ok"],
    ["Notas de teste", n.teste||0, n.teste?"bad":"ok"], ["Vendas canceladas", r.canc, r.canc?"sem":"ok"]
  ].map(([t,v,c]) => `<div class="nota"><div class="r">${t}</div><div class="v n">${int(v)}</div></div>`).join("") +
  `<div class="nota" style="grid-column:1/-1"><div class="r">Recebimentos de crediário no período (fora das vendas)</div><div class="v n">${brl(r.recebTotal)} <span style="font-size:13px;color:var(--muted);font-weight:500">em ${int(r.recebQtd)} recebimentos</span></div></div>`;

  const lin = (mapa, nome) => {
    const arr = [...mapa.entries()].sort((a,b)=>b[1].total-a[1].total), mx = Math.max(1,...arr.map(x=>x[1].total));
    return arr.length ? arr.map(([k,t]) => { const p = pct(t.fat,t.total);
      return `<div class="lin"><span class="nome">${esc(nome(k))}</span><span class="val n"><b>${brl0(t.total)}</b> · ${pctTxt(p)}</span>
        <div class="bar" style="width:${Math.max(3,t.total/mx*100)}%"><i style="width:${p}%;background:var(--fat)"></i><i style="flex:1;background:var(--afat)"></i></div></div>`; }).join("")
      : `<div class="vazio">Sem vendas</div>`;
  };
  $("#l-tipos").innerHTML = lin(r.tipos, k => TIPOS[k] || "Tipo "+k);
  $("#l-caixas").innerHTML = lin(r.caixas, k => "Caixa / aparelho "+k);
  const mxp = Math.max(1, ...r.produtos.map(p=>p[1].valor));
  $("#l-produtos").innerHTML = r.produtos.length ? r.produtos.map(([nome,p]) => `<div class="lin"><span class="nome" title="${esc(nome)}">${esc(nome)}</span>
     <span class="val n"><b>${brl0(p.valor)}</b> · ${(Math.round(p.qtd*1000)/1000).toLocaleString("pt-BR")}</span><div class="bar" style="width:${Math.max(3,p.valor/mxp*100)}%"><i style="flex:1;background:var(--azul)"></i></div></div>`).join("")
     : `<div class="vazio">Sem itens</div>`;

  desenharSemNota(r);
  $("#rodape-info").textContent = "Aliber Painel " + (INFO.versaoApp||"") + " · banco lido em " + new Date(DADOS.lidoEm).toLocaleString("pt-BR") +
    " · última venda: " + (DADOS.ultima ? dataBR(DADOS.ultima) : "-");
}

function desenharDias(r){
  const dias = []; for (let d = ESTADO.ini; d <= ESTADO.fim && dias.length < 400; d = somaDias(d,1)) dias.push(d);
  const W = 1180, H = 260, m = {l:62, r:10, t:12, b:30}, w = W-m.l-m.r, h = H-m.t-m.b;
  const mx = Math.max(1, ...dias.map(d => { const x = r.dias.get(d); return x ? x.fat + x.afat : 0; }));
  const passo = Math.pow(10, Math.floor(Math.log10(mx))); let top = Math.ceil(mx/passo)*passo; if (top/passo <= 2) top = Math.ceil(mx/(passo/2))*(passo/2);
  const y = v => m.t + h - v/top*h, bw = w/dias.length, larg = Math.max(2, Math.min(36, bw*0.7));
  let s = `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vendas por dia, faturado e a faturar">`;
  for (let i=0;i<=4;i++){ const v = top*i/4; s += `<line x1="${m.l}" x2="${W-m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/>
    <text x="${m.l-8}" y="${y(v)+4}" text-anchor="end" font-size="11.5" fill="var(--muted)">${brl0(v).replace("R$","").trim()}</text>`; }
  const cada = Math.ceil(dias.length / 16);
  dias.forEach((d,i) => {
    const x = r.dias.get(d) || {fat:0,afat:0,qtd:0,fatQtd:0}, cx = m.l + bw*i + bw/2, x0 = cx - larg/2;
    const yf = y(x.fat), ya = y(x.fat + x.afat), rr = Math.min(4, larg/2);
    if (x.fat > 0) s += `<rect x="${x0}" y="${yf}" width="${larg}" height="${m.t+h-yf}" fill="var(--fat)" rx="${x.afat>0?0:rr}"/>`;
    if (x.afat > 0) s += `<rect x="${x0}" y="${ya}" width="${larg}" height="${Math.max(0, yf-ya-(x.fat>0?2:0))}" fill="var(--afat)" rx="0"/>`;
    // ponta arredondada só no topo da pilha
    const topo = x.afat > 0 ? ya : yf; if (x.fat + x.afat > 0 && rr > 1) s += `<rect x="${x0}" y="${topo}" width="${larg}" height="${Math.min(rr*2, m.t+h-topo)}" rx="${rr}" fill="${x.afat>0?"var(--afat)":"var(--fat)"}"/>`;
    if (i % cada === 0) s += `<text x="${cx}" y="${H-10}" text-anchor="middle" font-size="11.5" fill="var(--muted)">${d.slice(8,10)}/${d.slice(5,7)}</text>`;
    s += `<rect x="${m.l+bw*i}" y="${m.t}" width="${bw}" height="${h}" fill="transparent" data-dica="${dataBR(d)}|${brl(x.fat+x.afat)}|${brl(x.fat)}|${brl(x.afat)}|${x.qtd} cupons, ${x.fatQtd} faturados"/>`;
  });
  s += `<line x1="${m.l}" x2="${W-m.r}" y1="${m.t+h}" y2="${m.t+h}" stroke="var(--line)"/></svg>`;
  $("#g-dias").innerHTML = s;
}

function desenharHoras(r){
  const W = 640, H = 220, m = {l:10, r:10, t:16, b:26}, w = W-m.l-m.r, h = H-m.t-m.b;
  let a = 23, b = 0; r.horas.forEach((x,i)=>{ if (x.qtd){ a = Math.min(a,i); b = Math.max(b,i); } });
  if (a > b){ a = 8; b = 22; }
  const hs = []; for (let i=a;i<=b;i++) hs.push(i);
  const mx = Math.max(1, ...hs.map(i=>r.horas[i].total)), bw = w/hs.length, larg = Math.min(30, bw*0.72);
  const pico = hs.reduce((p,i)=> r.horas[i].total > r.horas[p].total ? i : p, hs[0]);
  let s = `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vendas por horário">`;
  hs.forEach((i,k) => { const x = r.horas[i], hh = x.total/mx*h, cx = m.l+bw*k+bw/2;
    if (hh > 0) s += `<rect x="${cx-larg/2}" y="${m.t+h-hh}" width="${larg}" height="${hh}" rx="${Math.min(4,larg/2)}" fill="var(--azul)" opacity="${i===pico?1:.55}"/>`;
    if (i === pico && x.total) s += `<text x="${cx}" y="${m.t+h-hh-5}" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--fg)">${brl0(x.total)}</text>`;
    s += `<text x="${cx}" y="${H-8}" text-anchor="middle" font-size="11.5" fill="var(--muted)">${i}h</text>
      <rect x="${m.l+bw*k}" y="${m.t}" width="${bw}" height="${h}" fill="transparent" data-dica="${i}h às ${i}h59|${brl(x.total)}|||${x.qtd} cupons"/>`; });
  s += `<line x1="${m.l}" x2="${W-m.r}" y1="${m.t+h}" y2="${m.t+h}" stroke="var(--line)"/></svg>`;
  $("#g-horas").innerHTML = s;
}

function desenharSemNota(r){
  const formasSem = new Set(); r.semNota.forEach(v => (v.pags.length ? v.pags : [[-1]]).forEach(p => formasSem.add(p[0])));
  const opc = [["todas","Todas"], ["cartaopix","Cartão e Pix"], ...[...formasSem].sort((a,b)=>ORDEM_FORMAS.indexOf(a)-ORDEM_FORMAS.indexOf(b)).map(f=>[String(f), FORMAS[f]||"Forma "+f])];
  if (!opc.some(o=>o[0]===ESTADO.filtroSem)) ESTADO.filtroSem = "todas";
  $("#filtro-semnota").innerHTML = opc.map(([k,t]) => `<button type="button" data-f="${k}" class="${k===ESTADO.filtroSem?"on":""}">${esc(t)}</button>`).join("");
  const lista = r.semNota.filter(v => { const fs = v.pags.map(p=>p[0]);
    if (ESTADO.filtroSem === "todas") return true;
    if (ESTADO.filtroSem === "cartaopix") return fs.some(f => f===1||f===3||f===4);
    return (fs.length ? fs : [-1]).includes(Number(ESTADO.filtroSem)); });
  ESTADO.listaSem = lista;
  const soma = lista.reduce((s,v)=>s+v.total,0);
  $("#sub-semnota").textContent = `${int(lista.length)} vendas · ${brl(soma)} sem NFC-e/NF-e autorizada no período`;
  const ver = lista.slice(0, ESTADO.limite);
  $("#tab-semnota").innerHTML = lista.length ? `<thead><tr><th>Venda</th><th>Data e hora</th><th style="text-align:left">Tipo</th><th style="text-align:left">Pagamento</th><th>Valor</th><th style="text-align:left">Situação</th></tr></thead><tbody>` +
    ver.map(v => `<tr><td class="n">${esc(v.num)}</td><td class="n">${dataBR(v.dia)} ${v.dt.slice(11,16)}</td><td style="text-align:left">${esc(TIPOS[v.tipo]||"")}</td>
      <td style="text-align:left">${esc(v.pags.length ? [...new Set(v.pags.map(p=>FORMAS[p[0]]||"Forma "+p[0]))].join(" + ") : "Sem pagamento registrado")}</td>
      <td class="n">${brl(v.total)}</td><td style="text-align:left"><span class="tag ${v.st==="sem"?"sem":"bad"}">${ST_NOTA[v.st]}</span></td></tr>`).join("") + `</tbody>`
    : `<tbody><tr><td class="vazio">Todas as vendas do período têm nota fiscal. 👏</td></tr></tbody>`;
  $("#bt-mais").hidden = lista.length <= ESTADO.limite;
}

/* ---------------------------------------------------------------- dica (tooltip) */
document.addEventListener("mousemove", e => {
  const alvo = e.target.closest("[data-dica]"), d = $("#dica");
  if (!alvo){ d.hidden = true; return; }
  const [t, tot, fat, afat, ext] = alvo.dataset.dica.split("|");
  d.innerHTML = `<b>${esc(t)}</b><br>Vendido: <b>${tot}</b>` + (fat ? `<br><span style="color:#9DBBEF">■</span> Faturado: ${fat}` : "") +
    (afat ? `<br><span style="color:#F2B35A">■</span> A faturar: ${afat}` : "") + (ext ? `<br>${esc(ext)}` : "");
  d.hidden = false;
  const x = Math.min(e.clientX + 14, innerWidth - d.offsetWidth - 8), y = e.clientY + 14 + d.offsetHeight > innerHeight ? e.clientY - d.offsetHeight - 10 : e.clientY + 14;
  d.style.left = x+"px"; d.style.top = y+"px";
});

// no celular não há "mouse em cima": um toque mostra a dica
document.addEventListener("click", e => {
  const alvo = e.target.closest("[data-dica]");
  if (!alvo || !matchMedia("(hover: none)").matches) return;
  document.dispatchEvent(new MouseEvent("mousemove", {clientX:e.clientX, clientY:e.clientY, bubbles:true}));
  const d = $("#dica"); const [t, tot, fat, afat, ext] = alvo.dataset.dica.split("|");
  d.innerHTML = `<b>${esc(t)}</b><br>Vendido: <b>${tot}</b>` + (fat ? `<br>Faturado: ${fat}` : "") + (afat ? `<br>A faturar: ${afat}` : "") + (ext ? `<br>${esc(ext)}` : "");
  d.hidden = false; d.style.left = Math.min(e.clientX, innerWidth - d.offsetWidth - 8) + "px"; d.style.top = (e.clientY + 14) + "px";
  clearTimeout(d._t); d._t = setTimeout(() => d.hidden = true, 3500);
});

/* ---------------------------------------------------------------- telas */
function mostrarTela(qual){
  $("#tela-senha").hidden = qual !== "senha";
  $("#tela-espera").hidden = qual !== "espera";
  $("#painel").hidden = qual !== "painel";
  $("#faixa").hidden = qual !== "painel";
  $("#bt-imprimir").hidden = qual !== "painel";
}

function situacao(tipo, texto){
  const s = $("#situacao"); s.className = "situacao " + tipo; s.querySelector("span").textContent = texto; s.title = texto;
}

/* ---------------------------------------------------------------- período */
function intervalo(p, base){
  const d = new Date(base+"T12:00:00");
  return { hoje:[base,base], ontem:[somaDias(base,-1),somaDias(base,-1)], "7":[somaDias(base,-6),base],
    mes:[iso(new Date(d.getFullYear(), d.getMonth(), 1)), base],
    mesant:[iso(new Date(d.getFullYear(), d.getMonth()-1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))],
    ano:[d.getFullYear()+"-01-01", base] }[p];
}
function base(){
  // backup antigo / loja sem venda recente: conta a partir da última venda
  if (DADOS?.ultima && DADOS.ultima < somaDias(INFO.hoje, -2)) return DADOS.ultima;
  return INFO.hoje || iso(new Date());
}
function definirPeriodo(p){
  [ESTADO.ini, ESTADO.fim] = intervalo(p, base()); ESTADO.periodo = p; ESTADO.limite = 30;
  carregar();
}
function marcarChips(){
  $("#d-ini").value = ESTADO.ini; $("#d-fim").value = ESTADO.fim;
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c.dataset.p === ESTADO.periodo));
}

let carregando = null;
async function carregar(){
  const pedido = `/api/dados?ini=${ESTADO.ini}&fim=${ESTADO.fim}`;
  carregando = pedido;
  try {
    const d = await FONTE.dados(ESTADO.ini, ESTADO.fim);
    if (carregando !== pedido) return;
    for (const k of Object.keys(FORMAS)) FORMAS[k] = FORMAS_PADRAO[k];
    Object.assign(FORMAS, d.nomesFormas || {});
    const porId = new Map(d.vendas.map(v => [v.id, v]));
    d.produtos = d.produtos.map(([id, nome, qtd, valor]) => [porId.get(id), nome, qtd, valor]).filter(p => p[0]);
    const primeira = !DADOS;
    DADOS = d; INFO.hoje = d.hoje; ESTADO.versaoTela = d.versao;
    // primeira carga de um backup antigo: refaz o período a partir da última venda
    if (primeira && d.ultima && d.ultima < somaDias(d.hoje,-2) && ESTADO.periodo){ [ESTADO.ini, ESTADO.fim] = intervalo(ESTADO.periodo, base()); return carregar(); }
    const caixas = d.caixas || [];
    const sel = $("#f-caixa"), atual = sel.value;
    sel.innerHTML = `<option value="">Todos</option>` + caixas.map(c=>`<option value="${c}">${c}</option>`).join("");
    sel.value = caixas.includes(atual) ? atual : ""; ESTADO.caixa = sel.value;
    $("#empresa").textContent = (d.empresa || "PDV+") + " · PDV+ / Aliber Sistema";
    const av = $("#aviso-periodo");
    av.hidden = !(d.ultima && d.ultima < somaDias(d.hoje,-2));
    if (!av.hidden) av.innerHTML = `A última venda deste banco é de <b>${dataBR(d.ultima)}</b>. Os períodos “Hoje”, “Este mês” etc. contam a partir dessa data.`;
    marcarChips(); mostrarTela("painel"); desenhar();
  } catch(e){
    if (e.status === 401) return verificar();
    situacao("erro", e.message);
  }
}

/* ---------------------------------------------------------------- atualização automática */
async function verificar(){
  let e;
  try { e = await FONTE.estado(); }
  catch(err){
    if (err.status === 401){
      mostrarTela(err.precisaSenha ? "senha" : "espera");
      if (!err.precisaSenha){ $("#espera-tit").textContent = "Acesso pela rede desligado"; $("#espera-msg").textContent = err.message; }
      situacao("erro", err.precisaSenha ? "Senha necessária" : "Sem acesso");
      return;
    }
    situacao("erro", "Sem conexão com o computador do PDV+");
    return;
  }
  INFO = {...INFO, ...e};
  $("#bt-config").hidden = !e.local; $("#bt-config2").hidden = !e.local;
  if (!e.temDados){
    mostrarTela("espera");
    $("#espera-tit").textContent = e.erro ? "Não consegui ler o banco do PDV+" : "Lendo o banco do PDV+…";
    $("#espera-msg").textContent = e.erro || "Isso leva alguns segundos.";
    situacao(e.erro ? "erro" : "lendo", e.erro ? "Banco não encontrado" : "Lendo…");
    return;
  }
  if (e.erro) situacao("erro", "Atenção: " + e.erro + (e.lidoEm ? " (mostrando a leitura de " + hora(e.lidoEm) + ")" : ""));
  else if (e.aviso) situacao("erro", e.aviso);
  else situacao("", e.textoSituacao || ("Atualizado às " + hora(e.lidoEm) + (e.conferidoEm ? " · conferido às " + hora(e.conferidoEm) : "")));
  if (!DADOS){ ESTADO.periodo = "mes"; INFO.hoje = e.hoje; [ESTADO.ini, ESTADO.fim] = intervalo("mes", e.hoje); return carregar(); }
  if (e.versao !== ESTADO.versaoTela){
    // virou o dia com a tela aberta: períodos relativos andam junto
    if (ESTADO.periodo && e.hoje !== INFO.hojeAnterior) [ESTADO.ini, ESTADO.fim] = intervalo(ESTADO.periodo, base());
    carregar();
  }
  INFO.hojeAnterior = e.hoje;
}
let RELOGIO = null;
function iniciarPainel(){
  DADOS = null; ESTADO = {...ESTADO, versaoTela: undefined, ini:null, fim:null, periodo:"mes", tipo:"", caixa:"", filtroSem:"todas", limite:30};
  $("#f-tipo").value = "";
  clearInterval(RELOGIO); RELOGIO = setInterval(verificar, 15000);
  return verificar();
}
function pararPainel(){ clearInterval(RELOGIO); RELOGIO = null; DADOS = null; }
window.iniciarPainel = iniciarPainel; window.pararPainel = pararPainel; window.mostrarTela = mostrarTela; window.situacao = situacao;
document.addEventListener("visibilitychange", () => { if (!document.hidden && RELOGIO) verificar(); });

/* ---------------------------------------------------------------- eventos do painel */
$("#bt-imprimir").onclick = () => print();
document.querySelectorAll(".chip").forEach(c => c.onclick = () => definirPeriodo(c.dataset.p));
const mudarDatas = () => { const a = $("#d-ini").value, b = $("#d-fim").value; if (!a || !b) return;
  [ESTADO.ini, ESTADO.fim] = a <= b ? [a,b] : [b,a]; ESTADO.periodo = null; ESTADO.limite = 30; carregar(); };
$("#d-ini").onchange = $("#d-fim").onchange = mudarDatas;
$("#f-tipo").onchange = e => { ESTADO.tipo = e.target.value; desenhar(); };
$("#f-caixa").onchange = e => { ESTADO.caixa = e.target.value; desenhar(); };
$("#filtro-semnota").onclick = e => { const b = e.target.closest("button"); if (!b) return; ESTADO.filtroSem = b.dataset.f; ESTADO.limite = 30; desenharSemNota(calcular()); };
$("#bt-mais").onclick = () => { ESTADO.limite += 200; desenharSemNota(calcular()); };
$("#bt-csv").onclick = () => {
  const l = ESTADO.listaSem || [];
  const linhas = [["Venda","Data","Hora","Tipo","Pagamento","Valor","Situacao"].join(";"),
    ...l.map(v => [v.num, dataBR(v.dia), v.dt.slice(11,16), TIPOS[v.tipo]||"", [...new Set(v.pags.map(p=>FORMAS[p[0]]))].join(" + "),
      v.total.toFixed(2).replace(".",","), ST_NOTA[v.st]].map(x => `"${String(x).replace(/"/g,'""')}"`).join(";"))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿"+linhas.join("\r\n")], {type:"text/csv;charset=utf-8"}));
  a.download = `vendas-sem-nota_${ESTADO.ini}_a_${ESTADO.fim}.csv`; a.click();
};

$("#form-senha").onsubmit = async e => {
  e.preventDefault(); $("#senha-erro").textContent = "";
  try { await api("/api/entrar", {senha: $("#senha").value}); $("#senha").value = ""; verificar(); }
  catch(err){ $("#senha-erro").textContent = err.message; }
};

/* ---------------------------------------------------------------- configurações (só no computador do PDV+) */
let CHAVE_TEC = null;
async function abrirConfig(){
  $("#gaveta").hidden = $("#gaveta-fundo").hidden = false;
  $("#c-erro").textContent = "";
  try {
    const r = await api("/api/config"); const c = r.config;
    $("#c-pasta").value = c.pastaPdv || ""; $("#c-intervalo").value = c.intervaloS; $("#c-windows").checked = !!c.iniciarComWindows;
    $("#c-rede").checked = !!c.acessoRede; $("#c-porta").value = c.porta; $("#c-senha").value = "";
    $("#c-senha-rot").textContent = c.temSenhaRede ? "Trocar a senha de acesso pela rede (deixe vazio para manter)" : "Senha de acesso pela rede";
    for (const n of [5,6,7]) $("#c-f"+n).value = (c.nomesFormas||{})[n] || "";
    $("#c-banco").textContent = INFO.banco ? "Banco em uso: " + INFO.banco + (INFO.msLeitura ? ` (leitura em ${(INFO.msLeitura/1000).toLocaleString("pt-BR")} s)` : "") : "";
    mostrarEnderecos(r.rede, c.acessoRede);
    $("#t-versao").textContent = "Versão instalada: " + r.versaoApp;
    $("#c-pastadados").textContent = "Configurações guardadas em " + r.pastaDados;
    $("#achados").innerHTML = "";
    $("#c-codigo").value = "";
    $("#c-codigo-rot").textContent = c.nuvemCodigoFim ? `Código da loja (atual: ${c.nuvemCodigoFim} · cole outro só para trocar)` : "Código da loja";
    $("#c-icone-sit").textContent = "";
    mostrarNuvem(r.nuvem);
  } catch(e){ $("#c-erro").textContent = e.message; }
}
function mostrarNuvem(n){
  const el = $("#c-nuvem-sit"); if (!n) return;
  $("#bt-nuvem-desligar").hidden = !n.ativa; $("#bt-nuvem-enviar").hidden = !n.ativa;
  $("#bt-nuvem-ligar").textContent = n.ativa ? "Trocar o código e enviar" : "Ligar e enviar";
  const link = n.linkCelular || "";
  $("#c-celular").hidden = !(n.ativa && n.lojaId);
  if (link && $("#c-link").textContent !== link){
    $("#c-link").textContent = link;
    $("#lk-whats").href = "https://wa.me/?text=" + encodeURIComponent("Painel de vendas" + (n.lojaNome ? " · " + n.lojaNome : "") + ": " + link);
    try { const q = qrcode(0, "M"); q.addData(link); q.make(); $("#c-qr").innerHTML = q.createSvgTag({cellSize: 4, margin: 2, scalable: false}); } catch { $("#c-qr").textContent = ""; }
  }
  if (!n.ativa){ el.style.color = ""; el.textContent = n.temCodigo ? "Desligado. Clique em “Ligar e enviar”." : "Desligado. Cole o código da loja e clique em “Ligar e enviar”."; return; }
  if (n.ultimoErro){ el.textContent = "⚠ " + n.ultimoErro; el.style.color = "var(--bad)"; return; }
  el.style.color = "var(--ok)";
  el.textContent = n.enviando ? `Enviando… ${n.pendentes ? int(n.pendentes) + " vendas na fila" : ""}`
    : n.ultimoEnvio ? `✓ Ligado${n.lojaNome ? " · loja " + n.lojaNome : ""}. Último envio às ${hora(n.ultimoEnvio)} · ${int(n.total)} vendas no painel online (ano atual e anterior).`
    : "Ligado. Enviando pela primeira vez…";
}
setInterval(async () => { if (!$("#gaveta").hidden) { try { mostrarNuvem(await api("/api/nuvem")); } catch {} } }, 3000);
const erroNuvem = (e) => { const el = $("#c-nuvem-sit"); el.style.color = "var(--bad)"; el.textContent = "⚠ " + e.message; };
$("#bt-nuvem-enviar").onclick = async () => { $("#c-nuvem-sit").textContent = "Enviando…"; try { mostrarNuvem(await api("/api/nuvem/enviar", {})); } catch(e){ erroNuvem(e); } };
$("#bt-nuvem-ligar").onclick = async () => {
  const el = $("#c-nuvem-sit"); el.style.color = ""; el.textContent = "Ligando e enviando… (a primeira vez pode levar um minuto)";
  try {
    const n = await api("/api/nuvem/ligar", {codigo: $("#c-codigo").value, ativa: true});
    $("#c-codigo").value = ""; mostrarNuvem(n);
    const r = await api("/api/config"); $("#c-codigo-rot").textContent = r.config.nuvemCodigoFim ? `Código da loja (atual: ${r.config.nuvemCodigoFim} · cole outro só para trocar)` : "Código da loja";
  } catch(e){ erroNuvem(e); }
};
$("#bt-nuvem-desligar").onclick = async () => { try { mostrarNuvem(await api("/api/nuvem/ligar", {ativa: false})); } catch(e){ erroNuvem(e); } };
$("#bt-copiar-link").onclick = async () => {
  const t = $("#c-link").textContent;
  try { await navigator.clipboard.writeText(t); $("#bt-copiar-link").textContent = "Copiado!"; }
  catch { const r = document.createRange(); r.selectNodeContents($("#c-link")); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand("copy"); $("#bt-copiar-link").textContent = "Copiado!"; }
  setTimeout(() => $("#bt-copiar-link").textContent = "Copiar link", 2000);
};
const criarIcone = async (tipo) => {
  const el = $("#c-icone-sit"); el.style.color = ""; el.textContent = "Criando…";
  try { const r = await api("/api/atalho", {tipo}); el.style.color = "var(--ok)"; el.textContent = "✓ Ícone criado na área de trabalho: " + r.arquivo.split(/[\\/]/).pop(); }
  catch(e){ el.style.color = "var(--bad)"; el.textContent = "⚠ " + e.message; }
};
$("#bt-icone-app").onclick = () => criarIcone("app");
$("#bt-icone-online").onclick = () => criarIcone("online");
function mostrarEnderecos(rede, ligado){
  $("#c-enderecos").innerHTML = !ligado ? `<p class="dica-txt">Ligue o acesso para ver o endereço que se digita no celular.</p>`
    : rede.length ? `<p class="dica-txt">No celular, abra o navegador e digite:</p>` + rede.map(r => `<div class="endereco">${esc(r.url)}</div>`).join("")
    : `<p class="dica-txt">Este computador não está ligado a nenhuma rede.</p>`;
}
const fecharConfig = () => { $("#gaveta").hidden = $("#gaveta-fundo").hidden = true; };
$("#bt-config").onclick = $("#bt-config2").onclick = abrirConfig;
$("#bt-fechar").onclick = $("#gaveta-fundo").onclick = fecharConfig;
$("#bt-procurar").onclick = async () => {
  $("#achados").innerHTML = `<p class="dica-txt">Procurando…</p>`;
  try {
    const { bancos } = await api("/api/procurar");
    $("#achados").innerHTML = bancos.length ? bancos.map(b => `<button type="button" data-pasta="${esc(b.pasta)}"><b>${esc(b.pasta)}</b><br>
      alterado em ${new Date(b.modificado).toLocaleString("pt-BR")} · ${(b.tamanho/1048576).toLocaleString("pt-BR",{maximumFractionDigits:1})} MB</button>`).join("")
      : `<p class="dica-txt">Não achei nenhum banco do PDV+ neste computador. Use “Escolher pasta…”.</p>`;
  } catch(e){ $("#achados").innerHTML = `<p class="erro-txt">${esc(e.message)}</p>`; }
};
$("#achados").onclick = e => { const b = e.target.closest("button[data-pasta]"); if (b){ $("#c-pasta").value = b.dataset.pasta; $("#achados").innerHTML = `<p class="dica-txt">Clique em Salvar para usar esta pasta.</p>`; } };
$("#bt-escolher").onclick = async () => { try { const r = await api("/api/escolher-pasta", {}); if (r.pasta) $("#c-pasta").value = r.pasta; } catch(e){ $("#c-erro").textContent = e.message; } };
$("#bt-ler").onclick = async () => { situacao("lendo", "Lendo…"); try { await api("/api/ler-agora", {}); } catch(e){ $("#c-erro").textContent = e.message; } verificar(); };
$("#bt-salvar").onclick = async () => {
  $("#c-erro").textContent = "";
  const novo = { pastaPdv: $("#c-pasta").value, intervaloS: Number($("#c-intervalo").value), iniciarComWindows: $("#c-windows").checked,
    acessoRede: $("#c-rede").checked, porta: Number($("#c-porta").value), nomesFormas: {5:$("#c-f5").value, 6:$("#c-f6").value, 7:$("#c-f7").value} };
  if ($("#c-senha").value) novo.senhaRedeNova = $("#c-senha").value;
  try {
    const portaAntes = location.port;
    const r = await api("/api/config", novo);
    mostrarEnderecos(r.rede, r.config.acessoRede);
    $("#c-senha").value = "";
    $("#c-erro").innerHTML = `<span style="color:var(--ok)">Salvo.</span>`;
    if (String(r.config.porta) !== String(portaAntes)) { setTimeout(() => location.port = r.config.porta, 900); return; }
    ESTADO.versaoTela = -1; verificar();
  } catch(e){ $("#c-erro").textContent = e.message; }
};

// área do técnico: escolher a versão (igual ao Aliber Print)
$("#bt-tecnico").onclick = async () => {
  $("#t-erro").textContent = "";
  try {
    if (!CHAVE_TEC) CHAVE_TEC = (await api("/api/tecnico/entrar", {senha: $("#t-senha").value})).chave;
    $("#t-senha").value = ""; $("#t-entrar").hidden = true;
    const r = await api("/api/versoes", {chave: CHAVE_TEC});
    $("#t-versoes").innerHTML = r.versoes.length ? r.versoes.map(v => `<div class="versao"><div class="topo-v"><b>${esc(v.titulo)}</b>
      ${v.instalada ? `<span class="tag ok">Instalada</span>` : `<button class="bt" type="button" data-v="${esc(v.versao)}">${v.maisAntiga ? "Voltar para esta" : "Instalar"}</button>`}</div>
      <span class="dica-txt">${new Date(v.data).toLocaleDateString("pt-BR")} · ${v.tamanhoMB} MB</span>${v.notas ? `<pre>${esc(v.notas)}</pre>` : ""}</div>`).join("")
      : `<p class="dica-txt">Nenhuma versão publicada ainda.</p>`;
  } catch(e){ if (/senha/i.test(e.message)) { CHAVE_TEC = null; $("#t-entrar").hidden = false; } $("#t-erro").textContent = e.message; }
};
$("#t-versoes").onclick = async e => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  if (!confirm(`Instalar a versão ${b.dataset.v}? O programa fecha e abre de novo sozinho.`)) return;
  try {
    await api("/api/versoes/instalar", {chave: CHAVE_TEC, versao: b.dataset.v});
    const acompanhar = async () => { const s = await api("/api/versoes/estado");
      $("#t-erro").textContent = s.estado === "erro" ? s.erro : s.estado === "baixando" ? `Baixando… ${s.pct||0}%` : s.estado === "instalando" ? "Instalando, o programa vai reabrir…" : "Verificando…";
      if (s.estado !== "erro") setTimeout(acompanhar, 1000); };
    acompanhar();
  } catch(err){ $("#t-erro").textContent = err.message; }
};

if (!window.ALIBER_ONLINE) iniciarPainel();
