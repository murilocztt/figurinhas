// Bot do Figurinha Maker: envia figurinhas COM SOM pelo WhatsApp.
//
// ATENÇÃO: usa um cliente NÃO OFICIAL (Baileys). Isso viola os termos do WhatsApp e o
// número pode ser banido. Use um chip secundário, nunca o seu número principal.
//
// Uso:   node index.js            (na 1ª vez mostra o QR code para parear)
// Envia: POST http://127.0.0.1:8788/enviar  {gif: base64, wav: base64, para: "5567999999999"}
//        (o servidor.py faz essa ponte, protegida pela chave de acesso)
//
// Variáveis opcionais:
//   BOT_PORTA=8788
//   NUMEROS_PERMITIDOS=5567999999999,5511988887777   (recomendado: só envia para esses)
//   PACOTE="Figurinha Maker"  AUTOR="Meu nome"

import makeWASocket, {
  Browsers, DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { sendSoundSticker } from "wa-sound-sticker";
import http from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import qrcode from "qrcode-terminal";

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const PORTA = Number(process.env.BOT_PORTA || 8788);
const PERMITIDOS = (process.env.NUMEROS_PERMITIDOS || "")
  .split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean);
const PACOTE = process.env.PACOTE || "Figurinha Maker";
const AUTOR = process.env.AUTOR || "figurinha-maker";

const logger = pino({ level: process.env.LOG_LEVEL || "silent" });
let sock = null;
let conectado = false;
let ultimoEnvio = 0;

async function conectar() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(PASTA, "sessao"));
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  sock = makeWASocket({
    auth: state, logger, version, browser: Browsers.ubuntu("Figurinha Maker"),
    markOnlineOnConnect: false, syncFullHistory: false,
  });
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log("\nEscaneie no celular do BOT: WhatsApp → Configurações → Aparelhos conectados → Conectar aparelho\n");
      qrcode.generate(qr, { small: true });
    }
    if (connection === "open") {
      conectado = true;
      console.log(`✓ Bot conectado como ${numeroDoBot()}`);
    }
    if (connection === "close") {
      conectado = false;
      const codigo = lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.loggedOut) {
        console.log("Sessão encerrada no celular. Apague a pasta bot/sessao e pareie de novo.");
        process.exit(1);
      }
      console.log("Conexão caiu, reconectando…");
      setTimeout(conectar, 3000);
    }
  });
}

const numeroDoBot = () => (sock?.user?.id || "").split(":")[0].split("@")[0];

async function enviar({ gif, wav, para }) {
  const numero = String(para || "").replace(/\D/g, "");
  if (!conectado) throw Object.assign(new Error("Bot desconectado do WhatsApp."), { status: 503 });
  if (numero.length < 10) throw Object.assign(new Error("Número inválido. Use DDI + DDD + número, ex.: 5567999999999."), { status: 400 });
  if (PERMITIDOS.length && !PERMITIDOS.includes(numero)) {
    throw Object.assign(new Error("Esse número não está na lista de permitidos do bot."), { status: 403 });
  }
  // freio simples contra uso em massa (ajuda a evitar banimento)
  const espera = 4000 - (Date.now() - ultimoEnvio);
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));

  const [existe] = await sock.onWhatsApp(numero); // resolve o formato certo (ex.: 9º dígito)
  if (!existe?.exists) throw Object.assign(new Error("Esse número não tem WhatsApp."), { status: 404 });

  const dir = await mkdtemp(path.join(tmpdir(), "fm-bot-"));
  try {
    const gifPath = path.join(dir, "figurinha.gif");
    const wavPath = path.join(dir, "som.wav");
    await writeFile(gifPath, Buffer.from(gif, "base64"));
    await writeFile(wavPath, Buffer.from(wav, "base64"));
    const r = await sendSoundSticker(sock, existe.jid, {
      filePath: gifPath, audioPath: wavPath, fit: "contain",
      packName: PACOTE, publisher: AUTOR, emojis: ["🔊"],
    });
    ultimoEnvio = Date.now();
    console.log(`→ figurinha com som enviada para ${numero} (${Math.round(r.webpBytes / 1024)} KB + ${Math.round(r.audioBytes / 1024)} KB)`);
    return { ok: true, comSom: r.hasAudio };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function responder(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/status") {
    return responder(res, 200, { conectado, numero: conectado ? numeroDoBot() : null, restrito: PERMITIDOS.length > 0 });
  }
  if (req.method === "POST" && req.url === "/enviar") {
    let corpo = "";
    for await (const parte of req) {
      corpo += parte;
      if (corpo.length > 40e6) return responder(res, 413, { erro: "Arquivo grande demais." });
    }
    try {
      return responder(res, 200, await enviar(JSON.parse(corpo)));
    } catch (e) {
      console.log("✗", e.message);
      return responder(res, e.status || 500, { erro: e.message });
    }
  }
  responder(res, 404, { erro: "Rota desconhecida." });
}).listen(PORTA, "127.0.0.1", () => console.log(`Bot ouvindo em http://127.0.0.1:${PORTA} (só local)`));

conectar();
