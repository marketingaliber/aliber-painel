// Aliber Painel — contas (logins) do painel online. Roda no Supabase (Edge Function "contas").
// Criar/remover login precisa da chave de serviço, que só existe aqui dentro (nunca na página).
//
// Ações (POST JSON { acao, ... }):
//   primeiro_acesso {email, senha, senhaTecnico}  cria o 1º administrador da Aliber (só se não houver nenhum;
//                                                 exige a senha do técnico, a mesma dos programas da Aliber)
//   Daqui para baixo: só administrador logado (Authorization: Bearer <token do login>)
//   listar_acessos {loja_id} | criar_acesso {loja_id, email, senha} | remover_acesso {loja_id, user_id}
//   trocar_senha {user_id, senha} | listar_admins | criar_admin {email, senha} | remover_admin {user_id}
//   excluir_loja {loja_id}
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(URL_SB, SERVICO, { auth: { persistSession: false, autoRefreshToken: false } });

// senha do técnico (PBKDF2-SHA256), igual a core/marca.json dos programas da Aliber
const TECNICO = { sal: "a48a4575c10f36585086cb5f92d09227", iteracoes: 120000, hash: "0f8f8eac67ecb2d3446c067b45e932989d3bdd9c66f03e7d998b603e67c99783" };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resposta = (cod: number, obj: unknown) => new Response(JSON.stringify(obj), { status: cod, headers: { ...CORS, "Content-Type": "application/json" } });
class Erro extends Error { constructor(msg: string, public cod = 400) { super(msg); } }

const emailOk = (e: unknown) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
const senhaOk = (s: unknown) => typeof s === "string" && s.length >= 6;

async function pbkdf2Hex(senha: string, salHex: string, iter: number) {
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  // o sal é usado como TEXTO (igual ao crypto.pbkdf2Sync do Node com string)
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salHex), iterations: iter }, chave, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function usuarioDoPedido(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Erro("Faça login de novo.", 401);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new Erro("Faça login de novo.", 401);
  return data.user;
}
async function exigirAdmin(req: Request) {
  const u = await usuarioDoPedido(req);
  const { data } = await db.from("admins").select("user_id").eq("user_id", u.id).maybeSingle();
  if (!data) throw new Erro("Somente a Aliber pode fazer isso.", 403);
  return u;
}

// cria o login; se o e-mail já existe, devolve o usuário existente
async function obterOuCriarUsuario(email: string, senha?: string) {
  email = email.trim().toLowerCase();
  const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true });
  if (!error) return { user: data.user, novo: true };
  if (!/already|registered|exists/i.test(error.message)) throw new Erro(error.message);
  for (let pagina = 1; pagina <= 20; pagina++) {
    const { data: l, error: e2 } = await db.auth.admin.listUsers({ page: pagina, perPage: 1000 });
    if (e2) throw new Erro(e2.message);
    const achado = l.users.find((x) => (x.email || "").toLowerCase() === email);
    if (achado) return { user: achado, novo: false };
    if (l.users.length < 1000) break;
  }
  throw new Erro("Não consegui achar o login desse e-mail.");
}

async function atender(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  const acao = String(corpo.acao || "");

  if (acao === "primeiro_acesso") {
    const { count } = await db.from("admins").select("user_id", { count: "exact", head: true });
    if ((count || 0) > 0) throw new Erro("O primeiro acesso já foi feito. Entre com o e-mail e a senha da Aliber.");
    if (!emailOk(corpo.email)) throw new Erro("E-mail inválido.");
    if (!senhaOk(corpo.senha)) throw new Erro("A senha precisa ter pelo menos 6 caracteres.");
    const calc = await pbkdf2Hex(String(corpo.senhaTecnico || ""), TECNICO.sal, TECNICO.iteracoes);
    if (calc !== TECNICO.hash) throw new Erro("Senha do técnico incorreta.", 403);
    const { user } = await obterOuCriarUsuario(corpo.email, corpo.senha);
    await db.auth.admin.updateUserById(user.id, { password: corpo.senha });
    const { error } = await db.from("admins").insert({ user_id: user.id, email: user.email });
    if (error) throw new Erro(error.message);
    return { ok: true };
  }

  const eu = await exigirAdmin(req);

  if (acao === "listar_acessos") {
    const { data, error } = await db.from("acessos").select("user_id, email, criado_em").eq("loja_id", corpo.loja_id).order("email");
    if (error) throw new Erro(error.message);
    return { acessos: data };
  }
  if (acao === "criar_acesso") {
    if (!emailOk(corpo.email)) throw new Erro("E-mail inválido.");
    const { data: loja } = await db.from("lojas").select("id").eq("id", corpo.loja_id).maybeSingle();
    if (!loja) throw new Erro("Loja não encontrada.");
    if (corpo.senha && !senhaOk(corpo.senha)) throw new Erro("A senha precisa ter pelo menos 6 caracteres.");
    const { user, novo } = await obterOuCriarUsuario(corpo.email, corpo.senha || undefined);
    if (novo && !corpo.senha) throw new Erro("Informe uma senha para o login novo.");
    const { error } = await db.from("acessos").upsert({ user_id: user.id, loja_id: loja.id, email: user.email });
    if (error) throw new Erro(error.message);
    return { ok: true, novo, aviso: novo ? "" : "Esse e-mail já tinha login: a senha dele não foi trocada." };
  }
  if (acao === "remover_acesso") {
    const { error } = await db.from("acessos").delete().eq("loja_id", corpo.loja_id).eq("user_id", corpo.user_id);
    if (error) throw new Erro(error.message);
    // login sem nenhuma loja e que não é da Aliber: apaga o login
    const { count } = await db.from("acessos").select("loja_id", { count: "exact", head: true }).eq("user_id", corpo.user_id);
    const { data: adm } = await db.from("admins").select("user_id").eq("user_id", corpo.user_id).maybeSingle();
    if (!count && !adm) await db.auth.admin.deleteUser(corpo.user_id);
    return { ok: true };
  }
  if (acao === "trocar_senha") {
    if (!senhaOk(corpo.senha)) throw new Erro("A senha precisa ter pelo menos 6 caracteres.");
    const { error } = await db.auth.admin.updateUserById(corpo.user_id, { password: corpo.senha });
    if (error) throw new Erro(error.message);
    return { ok: true };
  }
  if (acao === "listar_admins") {
    const { data, error } = await db.from("admins").select("user_id, email, criado_em").order("email");
    if (error) throw new Erro(error.message);
    return { admins: data, eu: eu.id };
  }
  if (acao === "criar_admin") {
    if (!emailOk(corpo.email)) throw new Erro("E-mail inválido.");
    if (corpo.senha && !senhaOk(corpo.senha)) throw new Erro("A senha precisa ter pelo menos 6 caracteres.");
    const { user, novo } = await obterOuCriarUsuario(corpo.email, corpo.senha || undefined);
    if (novo && !corpo.senha) throw new Erro("Informe uma senha para o login novo.");
    const { error } = await db.from("admins").upsert({ user_id: user.id, email: user.email });
    if (error) throw new Erro(error.message);
    return { ok: true };
  }
  if (acao === "remover_admin") {
    if (corpo.user_id === eu.id) throw new Erro("Você não pode remover o seu próprio acesso.");
    const { error } = await db.from("admins").delete().eq("user_id", corpo.user_id);
    if (error) throw new Erro(error.message);
    return { ok: true };
  }
  if (acao === "excluir_loja") {
    const { error } = await db.from("lojas").delete().eq("id", corpo.loja_id);
    if (error) throw new Erro(error.message);
    return { ok: true };
  }
  throw new Erro("Ação desconhecida.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resposta(405, { erro: "Use POST." });
  try { return resposta(200, await atender(req)); }
  catch (e) { return resposta(e instanceof Erro ? e.cod : 400, { erro: e instanceof Error ? e.message : String(e) }); }
});
