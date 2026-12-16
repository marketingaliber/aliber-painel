// Banco FALSO no formato do PDV+ (sem dados de cliente), para testes.
const iso = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
export function bancoExemplo(db, hoje = new Date()){
  db.exec(`create table venda (id_venda text primary key, codigo_dispositivo int, codigo_venda int, data_hora_criado text, data_hora_finalizada text,
      data_hora_deletado text, cancelada_pelo_usuario int, tipo_venda int, valor_total real, valor_total_liquido_itens real, delivery_taxa_valor real,
      valor_total_taxas_servico real, valor_total_acrescimos real, desconto_reais real, valor_troco real, id_nota_fiscal text, nome_cliente text);
    create table venda_forma_pagamento (id_venda_forma_pagamento text primary key, id_venda text, data_hora_deletado text, pagamento_cancelado_pelo_usuario int, forma_pagamento int, valor real);
    create table venda_item (id_venda_item text primary key, id_venda text, id_produto text, data_hora_deletado text, cancelado int, qtd real, valor_total real, preco_custo_unitario real);
    create table produto (id_produto text primary key, nome text);
    create table nota_fiscal (id_nota_fiscal text primary key, modelo text, numero int, situacao int, is_pendente int, is_offline int, is_ambiente_producao int, valor_total real);
    create table dados_empresa (nome text, razao_social text, data_hora_deletado text);
    insert into dados_empresa values ('Restaurante Exemplo','RESTAURANTE EXEMPLO LTDA',null);`);
  const prods = [["Almoço self-service (kg)",59.9,22,1],["Refrigerante lata",7,3.2,0],["Suco natural 500 ml",10,3.5,0],["Água mineral",4,1.2,0],
    ["Marmitex grande",28,11,0],["Cerveja long neck",12,5.5,0],["Sobremesa do dia",9,3,0],["Café expresso",5,1,0],["Porção de batata",32,10,0],["Picanha na chapa",89,40,0]];
  prods.forEach((p,i) => db.prepare("insert into produto values (?,?)").run(...["p"+i, p[0]]));
  let seed = 7; const rnd = () => (seed = (seed*16807) % 2147483647) / 2147483647;
 const ini = new Date(hoje.getFullYear(), hoje.getMonth()-2, 1);
  let cod = 1000, nn = 5000, k = 0;
  const pesoHora = [11,11,12,12,12,12,13,13,13,14,18,19,19,20,20,21,22];
  db.exec("begin");
  for (let d = new Date(ini); d <= hoje; d.setDate(d.getDate()+1)){
    const dia = iso(d), dom = d.getDay()===0, n = Math.round((dom?18:32) + rnd()*14) * (d.getDay()===5||d.getDay()===6 ? 1.3 : 1);
    const ehHoje = dia === iso(hoje);
    for (let j=0;j<n;j++){
      const hora = pesoHora[Math.floor(rnd()*pesoHora.length)];
      if (ehHoje && hora > hoje.getHours()) continue;
      const dt = `${dia}T${String(hora).padStart(2,"0")}:${String(Math.floor(rnd()*60)).padStart(2,"0")}:00`;
      const id = "v"+(++k), disp = rnd()<0.7 ? 1 : 2, tipo = rnd()<0.6 ? 3 : (rnd()<0.6 ? 1 : 2);
      let itens = 0, custo = 0; const nItens = 1 + Math.floor(rnd()*3);
      for (let t=0;t<nItens;t++){ const pi = t===0 && rnd()<0.6 ? 0 : 1+Math.floor(rnd()*9), p = prods[pi];
        const q = p[3] ? Math.round((0.3+rnd()*0.5)*1000)/1000 : 1+Math.floor(rnd()*2); const val = Math.round(q*p[1]*100)/100;
        itens += val; custo += q*p[2]; db.prepare("insert into venda_item values (?,?,?,null,0,?,?,?)").run(...[id+"i"+t, id, "p"+pi, q, val, p[2]]); }
      const entrega = tipo===2 ? 6 : 0, servico = tipo===3 ? Math.round(itens*0.1*100)/100 : 0, total = Math.round((itens+entrega+servico)*100)/100;
      const r = rnd(); const forma = r<0.2 ? 0 : r<0.45 ? 1 : r<0.65 ? 4 : r<0.95 ? 3 : 2;
      let troco = 0;
      const cancel = rnd() < 0.015;
      if (forma === 0){ const pago = Math.ceil(total/10)*10; troco = Math.round((pago-total)*100)/100;
        db.prepare("insert into venda_forma_pagamento values (?,?,null,0,0,?)").run(...[id+"p", id, pago]); }
      else if (rnd() < 0.08){ const parte = Math.round(total*0.5*100)/100;
        db.prepare("insert into venda_forma_pagamento values (?,?,null,0,?,?)").run(...[id+"p", id, forma, parte]);
        db.prepare("insert into venda_forma_pagamento values (?,?,null,0,3,?)").run(...[id+"q", id, Math.round((total-parte)*100)/100]); }
      else db.prepare("insert into venda_forma_pagamento values (?,?,null,0,?,?)").run(...[id+"p", id, forma, total]);
      // chance de ter nota: dinheiro quase sempre, cartão/pix menos (o Faturador emite depois), crediário raramente
      const velho = (hoje - d) / 864e5;
      const chance = forma===0 ? 0.93 : forma===2 ? 0.25 : (velho > 10 ? 0.86 : 0.55);
      let idn = null;
      if (!cancel && rnd() < chance){ idn = "n"+(++nn); const sr = rnd();
        db.prepare("insert into nota_fiscal values (?,?,?,?,?,?,1,?)").run(...[idn, rnd()<0.03?"55":"65", nn, sr<0.01?3:(sr<0.02?2:1), (sr>0.995?1:0), 0, total]); }
      db.prepare("insert into venda values (?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,?,null)").run(...[id, disp, ++cod, dt, dt, cancel?dt:null, cancel?1:0, tipo, total, itens, entrega, servico, troco, idn]);
    }
    if (rnd()<0.3){ const id="r"+(++k), dt=`${dia}T10:15:00`; db.prepare("insert into venda values (?,1,?,?,?,null,0,1,80,0,0,0,0,0,0,null,null)").run(...[id, ++cod, dt, dt]);
      db.prepare("insert into venda_forma_pagamento values (?,?,null,0,3,80)").run(...[id+"p", id]); }
  }
  db.exec("commit");
  return db;
}

