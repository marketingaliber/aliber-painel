// Monta o painel ONLINE em docs/ (GitHub Pages) a partir da mesma tela do app local (panel/).
// Uso: node ferramentas/montar-online.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const docs = path.join(raiz, "docs");
fs.rmSync(docs, { recursive: true, force: true });
fs.mkdirSync(path.join(docs, "fontes"), { recursive: true });
for (const f of ["painel.css", "painel.js", "logo.png", "icone.png"]) fs.copyFileSync(path.join(raiz, "panel", f), path.join(docs, f));
for (const f of fs.readdirSync(path.join(raiz, "panel", "fontes"))) fs.copyFileSync(path.join(raiz, "panel", "fontes", f), path.join(docs, "fontes", f));
fs.copyFileSync(path.join(raiz, "online", "online.js"), path.join(docs, "online.js"));
fs.copyFileSync(path.join(raiz, "online", "online.css"), path.join(docs, "online.css"));
for (const f of ["icone-192.png", "icone-512.png"]) fs.copyFileSync(path.join(raiz, "online", f), path.join(docs, f));
// "Adicionar à tela inicial" no celular abre como aplicativo, com o ícone da Aliber
fs.writeFileSync(path.join(docs, "manifest.webmanifest"), JSON.stringify({
  name: "Aliber Painel", short_name: "Aliber Painel", description: "Painel de vendas e faturamento do PDV+",
  start_url: "./", scope: "./", display: "standalone", background_color: "#EEF2F8", theme_color: "#1B4FA0", lang: "pt-BR",
  icons: [{ src: "icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" }],
}, null, 2));
fs.copyFileSync(path.join(raiz, "node_modules", "@supabase", "supabase-js", "dist", "umd", "supabase.js"), path.join(docs, "supabase.js"));
const nuvem = fs.readFileSync(path.join(raiz, "core", "nuvem.js"), "utf8");
const url = nuvem.match(/url: "([^"]+)"/)[1], chave = nuvem.match(/chave: "([^"]+)"/)[1];
fs.writeFileSync(path.join(docs, "config.js"), `// gerado por ferramentas/montar-online.mjs\nwindow.ALIBER_CONFIG = ${JSON.stringify({ url, chave })};\n`);

let html = fs.readFileSync(path.join(raiz, "panel", "painel.html"), "utf8");
const trocar = (de, para) => { if (!html.includes(de)) throw new Error("Não achei no painel.html: " + de); html = html.replace(de, para); };
trocar('<link rel="stylesheet" href="painel.css">', '<link rel="stylesheet" href="painel.css">\n<link rel="stylesheet" href="online.css">\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Aliber Painel">');
trocar('<script src="qrcode.js"></script>\n', '');
trocar('<button class="bt" id="bt-config" type="button" hidden>Configurações</button>',
  '<button class="bt" id="bt-config" type="button" hidden>Configurações</button>\n    <span id="quem"></span>\n    <button class="bt" id="bt-lojas" type="button" hidden>← Lojas</button>\n    <button class="bt" id="bt-minhasenha" type="button" hidden>Trocar minha senha</button>\n    <button class="bt" id="bt-sair" type="button" hidden>Sair</button>');
trocar('<main id="painel" hidden>', fs.readFileSync(path.join(raiz, "online", "fragmento.html"), "utf8") + '\n<main id="painel" hidden>');
trocar('<script src="painel.js"></script>', '<script src="supabase.js"></script>\n<script src="config.js"></script>\n<script src="online.js"></script>\n<script src="painel.js"></script>');
trocar('<title>Aliber Painel · Vendas e Faturamento</title>', '<title>Aliber Painel online · Vendas e Faturamento</title>\n<meta name="robots" content="noindex">');
fs.writeFileSync(path.join(docs, "index.html"), html);
fs.writeFileSync(path.join(docs, ".nojekyll"), "");
console.log("docs/ montado:", fs.readdirSync(docs).join(", "));
