// Aliber Painel — processo principal (Electron).
// Fica na bandeja (perto do relógio), lê o banco do PDV+ sozinho e serve o painel
// para a janela deste computador e para os celulares da loja.
import { app, BrowserWindow, Tray, Menu, dialog, shell, net, nativeImage } from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as dados from "../core/dados.js";
import * as servico from "../core/servico.js";
import * as servidor from "../core/servidor.js";
import * as nuvem from "../core/nuvem.js";
import { listarVersoes, urlDaVersao } from "../core/versoes.js";
import electronUpdater from "electron-updater";

const { autoUpdater } = electronUpdater;
const here = path.dirname(fileURLToPath(import.meta.url));
app.setAppUserModelId("br.com.aliber.painel");
if (!app.requestSingleInstanceLock()) app.quit();

let janela = null, bandeja = null, saindo = false;
// instalado pelo instalador = tem o app-update.yml (a cópia de teste em .zip não tem)
const instalado = () => app.isPackaged && fs.existsSync(path.join(process.resourcesPath, "app-update.yml"));
const escondido = process.argv.includes("--escondido");   // aberto pelo Windows: fica só na bandeja
const enderecoLocal = () => `http://127.0.0.1:${servidor.porta() || dados.config().porta}/`;

/* ---------- troca de versão (área do técnico), igual ao Aliber Print ---------- */
const atualizacao = {
  estado: { estado: "parado" },
  set(e) { this.estado = { ...this.estado, ...e }; },
  instalarVersao(versao) {
    if (!instalado()) throw new Error("Esta é uma cópia de teste (sem instalador) e não troca de versão. Baixe e rode o AliberPainel-Instalador.exe (Releases do GitHub) e depois apague a pasta da cópia de teste.");
    if (["baixando", "verificando", "instalando"].includes(this.estado.estado)) throw new Error("Já existe uma instalação em andamento.");
    this.set({ estado: "verificando", versao, pct: 0, erro: null });
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = true;
    autoUpdater.setFeedURL({ provider: "generic", url: urlDaVersao(versao) });
    autoUpdater.checkForUpdates().catch((e) => this.set({ estado: "erro", erro: String(e?.message || e).split("\n")[0] }));
  },
};
function prepararAtualizacao() {
  autoUpdater.logger = null;
  const erro = (e) => atualizacao.set({ estado: "erro", erro: String(e?.message || e).split("\n")[0] });
  autoUpdater.on("update-available", () => { atualizacao.set({ estado: "baixando", pct: 0 }); autoUpdater.downloadUpdate().catch(erro); });
  autoUpdater.on("update-not-available", () => atualizacao.set({ estado: "erro", erro: "Essa já é a versão instalada." }));
  autoUpdater.on("download-progress", (p) => atualizacao.set({ estado: "baixando", pct: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", () => {
    atualizacao.set({ estado: "instalando", pct: 100 });
    setTimeout(() => { saindo = true; autoUpdater.quitAndInstall(true, true); }, 1500);
  });
  autoUpdater.on("error", erro);
}

function iniciarComWindows(ligar) {
  if (process.platform !== "win32" || !instalado()) return;   // cópia de teste não entra na inicialização do Windows
  app.setLoginItemSettings({ openAtLogin: !!ligar, args: ["--escondido"] });
}

function abrirJanela() {
  if (janela) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus(); return; }
  janela = new BrowserWindow({
    width: 1320, height: 880, minWidth: 900, minHeight: 600,
    title: "Aliber Painel", backgroundColor: "#EEF2F8", show: false,
    icon: path.join(here, "assets", "icon.png"),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  janela.once("ready-to-show", () => { janela.maximize(); janela.show(); });
  janela.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  // downloads (planilha CSV) vão para a pasta Downloads sem perguntar
  janela.webContents.session.on("will-download", (_e, item) => item.setSavePath(path.join(app.getPath("downloads"), item.getFilename())));
  // fechar a janela só esconde: o painel continua atualizando para os celulares
  janela.on("close", (e) => { if (!saindo) { e.preventDefault(); janela.hide(); } });
  janela.on("closed", () => { janela = null; });
  janela.loadURL(enderecoLocal());
  if (process.env.ALIBER_DEV) janela.webContents.openDevTools({ mode: "detach" });
}

function criarBandeja() {
  const icone = nativeImage.createFromPath(path.join(here, "assets", "icon.png")).resize({ width: 16, height: 16 });
  bandeja = new Tray(icone);
  bandeja.setToolTip("Aliber Painel — vendas e faturamento");
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir o painel", click: abrirJanela },
    { label: "Abrir no navegador", click: () => shell.openExternal(enderecoLocal()) },
    { type: "separator" },
    { label: "Sair do Aliber Painel", click: () => { saindo = true; app.quit(); } },
  ]));
  bandeja.on("click", abrirJanela);
}

app.on("second-instance", abrirJanela);
app.on("before-quit", () => { saindo = true; });
app.on("window-all-closed", () => {});   // continua rodando na bandeja

app.whenReady().then(async () => {
  dados.iniciar(process.env.ALIBER_DADOS || path.join(app.getPath("appData"), "Aliber Painel"));
  prepararAtualizacao();
  iniciarComWindows(dados.config().iniciarComWindows);
  nuvem.usarFetch((u, o) => net.fetch(u, o));
  servico.iniciar({ versao: app.getVersion() });
  try {
    await servidor.iniciar({
      versao: app.getVersion(),
      ganchos: {
        iniciarComWindows,
        escolherPasta: async () => {
          const r = await dialog.showOpenDialog(janela, { title: "Pasta do PDV+", defaultPath: dados.config().pastaPdv || "C:\\", properties: ["openDirectory"] });
          return r.canceled ? null : r.filePaths[0];
        },
        listarVersoes: async () => ({ atual: app.getVersion(), versoes: await listarVersoes(app.getVersion(), (u, o) => net.fetch(u, o)) }),
        instalarVersao: (v) => atualizacao.instalarVersao(v),
        estadoAtualizacao: () => atualizacao.estado,
        portaMudou: () => janela?.loadURL(enderecoLocal()),
        criarAtalho: (tipo, linkOnline) => {
          if (process.platform !== "win32") throw new Error("Os ícones só podem ser criados no Windows.");
          if (!instalado()) throw new Error("Esta é uma cópia de teste: instale o Aliber Painel pelo instalador para criar o ícone.");
          const mesa = app.getPath("desktop");
          if (tipo === "app") {
            const arq = path.join(mesa, "Aliber Painel.lnk");
            const ok = shell.writeShortcutLink(arq, "create", { target: process.execPath, cwd: path.dirname(process.execPath),
              description: "Painel de vendas e faturamento do PDV+", icon: process.execPath, iconIndex: 0, appUserModelId: "br.com.aliber.painel" });
            if (!ok) throw new Error("O Windows não deixou criar o ícone na área de trabalho.");
            return arq;
          }
          // painel online: atalho de internet (.url) com o ícone da Aliber
          const arq = path.join(mesa, "Aliber Painel online.url");
          fs.writeFileSync(arq, `[InternetShortcut]\r\nURL=${linkOnline}\r\nIconFile=${process.execPath}\r\nIconIndex=0\r\n`);
          return arq;
        },
        erroServidor: (e) => dialog.showErrorBox("Aliber Painel", e.message),
      },
    });
  } catch (e) {
    dialog.showErrorBox("Aliber Painel", e.message);
  }
  criarBandeja();
  if (!escondido) abrirJanela();
});
