/* Figurinha Maker - tudo roda no navegador.
   Codificador de GIF: gifenc (carregado do jsDelivr na primeira geração). */

const GIFENC_URL = "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js";
const $ = (s) => document.querySelector(s);

const els = {
  dropzone: $("#dropzone"), arquivo: $("#arquivo"), formLink: $("#form-link"), link: $("#link"),
  status: $("#status"), previa: $("#previa-fonte"), grupoTempo: $("#grupo-tempo"),
  campoTrecho: $("#campo-trecho"), tIni: $("#t-ini"), tFim: $("#t-fim"),
  outTrecho: $("#out-trecho"), notaTrecho: $("#nota-trecho"), testarTrecho: $("#testar-trecho"),
  velocidade: $("#velocidade"), outVelocidade: $("#out-velocidade"), outFinal: $("#out-final"), reverso: $("#reverso"),
  corFundo: $("#cor-fundo"), gerar: $("#gerar"), progresso: $(".progresso"), barra: $("#barra"),
  img: $("#img-resultado"), vazio: $("#vazio"), info: $("#info-resultado"),
  baixar: $("#baixar"), compartilhar: $("#compartilhar"), baixarWebp: $("#baixar-webp"), copiar: $("#copiar"),
  recentesWrap: $("#recentes-wrap"), recentes: $("#recentes"),
};

const opcoes = { fps: 12, ajuste: "contain", fundo: "transparente", lado: 512 };

/* Fonte atual:
   { tipo: "estatica", bitmap, w, h }
   { tipo: "gif", quadros: [{ img, inicio, dur }], total, w, h }
   { tipo: "video", video, total, w, h } */
let fonte = null;
let resultado = null; // { blob, url, nome, webpBlob }
let gifenc = null;

/* ---------- utilidades ---------- */
function status(msg, tipo = "") {
  els.status.textContent = msg;
  els.status.className = "status " + tipo;
}
const fmt = (n) => n.toFixed(1).replace(".", ",") + " s";
const kb = (b) => (b / 1024).toFixed(0) + " KB";
const proximoQuadro = () => new Promise((r) => requestAnimationFrame(() => r()));

function limparFonte() {
  if (fonte?.tipo === "gif") fonte.quadros.forEach((q) => q.img.close?.());
  if (fonte?.tipo === "estatica") fonte.bitmap.close?.();
  if (fonte?.url) URL.revokeObjectURL(fonte.url);
  fonte = null;
  els.previa.innerHTML = "";
  els.previa.hidden = true;
  els.grupoTempo.hidden = true;
  els.gerar.disabled = true;
}

/* ---------- carregar entrada ---------- */
async function carregarArquivo(arquivo) {
  limparFonte();
  status("Carregando…");
  try {
    const tipo = arquivo.type || adivinharTipo(arquivo.name);
    if (tipo.startsWith("video/")) await carregarVideo(arquivo);
    else if (tipo === "image/gif" || tipo === "image/webp" || tipo === "image/apng") await carregarAnimada(arquivo, tipo);
    else if (tipo.startsWith("image/")) await carregarEstatica(arquivo);
    else throw new Error("Formato não suportado: " + (tipo || "desconhecido"));

    fonte.arquivo = arquivo;
    mostrarPrevia(arquivo);
    els.gerar.disabled = false;
    if (typeof aoMudarFonte === "function") aoMudarFonte();
    const desc = fonte.tipo === "estatica" ? "imagem estática" : `${fonte.tipo === "video" ? "vídeo" : "animação"} de ${fmt(fonte.total)}`;
    status(`Pronto: ${desc} (${fonte.w}×${fonte.h})`, "ok");
  } catch (e) {
    console.error(e);
    limparFonte();
    status(e.message || "Não consegui ler esse arquivo.", "erro");
  }
}

function adivinharTipo(nome = "") {
  const ext = nome.split(".").pop().toLowerCase();
  return { gif: "image/gif", webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
           mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" }[ext] || "";
}

async function carregarEstatica(arquivo) {
  const bitmap = await createImageBitmap(arquivo);
  fonte = { tipo: "estatica", bitmap, w: bitmap.width, h: bitmap.height };
}

async function carregarAnimada(arquivo, tipo) {
  // ImageDecoder (Chrome/Edge/Opera) lê cada quadro do GIF/WebP animado
  if (!("ImageDecoder" in window)) {
    status("Seu navegador não decodifica animações: usando só o primeiro quadro. Use Chrome ou Edge para GIFs animados.", "erro");
    return carregarEstatica(arquivo);
  }
  const dec = new ImageDecoder({ data: await arquivo.arrayBuffer(), type: tipo });
  await dec.tracks.ready;
  await dec.completed;
  const n = dec.tracks.selectedTrack.frameCount;
  if (n <= 1) { dec.close(); return carregarEstatica(arquivo); }

  const quadros = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    const dur = Math.max((image.duration || 100000) / 1e6, 0.02); // µs -> s
    quadros.push({ img: image, inicio: t, dur });
    t += dur;
  }
  dec.close();
  fonte = { tipo: "gif", quadros, total: t, w: quadros[0].img.displayWidth, h: quadros[0].img.displayHeight };
  configurarTempo(t);
}

async function carregarVideo(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
  await new Promise((ok, erro) => {
    video.onloadeddata = ok;
    video.onerror = () => erro(new Error("Não consegui abrir esse vídeo (formato não suportado pelo navegador)."));
  });
  fonte = { tipo: "video", video, url, total: video.duration, w: video.videoWidth, h: video.videoHeight };
  configurarTempo(video.duration);
}

/* ---------- trecho (só aparece quando a mídia passa do limite) ---------- */
// figurinha final: até 10 s; com som e animada, até 5 s (limite do WhatsApp)
const limiteFigurinha = () => (typeof somLimite === "function" ? somLimite() : 10);
let trecho = { ini: 0, fim: 0 };

const velocidade = () => +els.velocidade.value;
const maxTrecho = () => limiteFigurinha() * velocidade(); // em 2× cabem 20 s do vídeo

function parseTempo(txt) {
  const partes = String(txt).trim().replace(",", ".").split(":");
  if (!partes.length || partes.some((p) => p === "" || isNaN(p))) return NaN;
  return partes.reduce((acc, p) => acc * 60 + +p, 0); // aceita 75, 1:15, 1:15.5, 0:01:15
}

function mmss(t) {
  t = Math.round(t * 10) / 10;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = (s % 1 ? s.toFixed(1) : String(s)).padStart(s % 1 ? 4 : 2, "0");
  return `${m}:${ss}`;
}

function configurarTempo(total) {
  els.grupoTempo.hidden = false;
  trecho = { ini: 0, fim: Math.min(total, maxTrecho()) };
  atualizarTempo();
}

// Garante 0 ≤ ini < fim ≤ total e fim − ini ≤ limite. "fixo" diz qual ponta o usuário mexeu.
function ajustarTrecho(fixo = "ini") {
  const total = fonte.total;
  const lim = Math.min(maxTrecho(), total);
  let { ini, fim } = trecho;
  ini = Math.min(Math.max(0, ini), Math.max(0, total - 0.1));
  fim = Math.min(Math.max(fim, ini + 0.1), total);
  if (fim - ini > lim) {
    if (fixo === "fim") ini = Math.max(0, fim - lim);
    else fim = Math.min(total, ini + lim);
  }
  trecho = { ini, fim };
}

function lerCampoTrecho(qual) {
  const input = qual === "ini" ? els.tIni : els.tFim;
  const t = parseTempo(input.value);
  input.classList.toggle("invalido", isNaN(t));
  if (isNaN(t)) return;
  const antes = trecho.fim - trecho.ini;
  trecho[qual] = t;
  // mexeu só no início e o fim ficou para trás: mantém o tamanho do trecho
  if (qual === "ini" && trecho.fim <= t) trecho.fim = t + antes;
  const pedido = trecho.fim - trecho.ini;
  ajustarTrecho("ini"); // o início escolhido manda; o fim é cortado se passar do limite
  if (pedido - (trecho.fim - trecho.ini) > 0.05) {
    status(`Trecho limitado a ${fmt(trecho.fim - trecho.ini)} (figurinha de até ${limiteFigurinha()} s` +
      (velocidade() < 2 ? "; em velocidade 2× cabe o dobro" : "") + ").", "aviso");
  }
  atualizarTempo();
  irPreviaPara(trecho.ini);
}

function irPreviaPara(t) {
  const v = els.previa.querySelector("video");
  if (v && Math.abs(v.currentTime - t) > 0.05) v.currentTime = t;
}

function atualizarTempo() {
  if (!fonte || fonte.tipo === "estatica") return;
  const vel = velocidade();
  els.outVelocidade.textContent = String(vel).replace(".", ",") + "×";

  // seletor só aparece se a mídia não couber inteira na figurinha
  const precisa = fonte.total > limiteFigurinha() || fonte.total / vel > limiteFigurinha();
  els.campoTrecho.hidden = !precisa;
  if (!precisa) trecho = { ini: 0, fim: fonte.total };
  ajustarTrecho();

  const ehVideo = fonte.tipo === "video";
  document.querySelectorAll("[data-marcar], #testar-trecho").forEach((b) => (b.hidden = !ehVideo));
  if (document.activeElement !== els.tIni) els.tIni.value = mmss(trecho.ini);
  if (document.activeElement !== els.tFim) els.tFim.value = mmss(trecho.fim);
  els.tIni.classList.remove("invalido"); els.tFim.classList.remove("invalido");

  const dur = trecho.fim - trecho.ini;
  els.outTrecho.textContent = fmt(dur);
  els.notaTrecho.textContent =
    `${ehVideo ? "O vídeo" : "A animação"} tem ${mmss(fonte.total)}. Escolha até ${fmt(Math.min(maxTrecho(), fonte.total))}` +
    (ehVideo ? " — digite (ex.: 1:02 ~ 1:12) ou use ⏱ para pegar o tempo do player." : " (ex.: 0:05 ~ 0:12).");
  els.outFinal.textContent = `Figurinha final: ${fmt(dur / vel)}` +
    (els.reverso.getAttribute("aria-pressed") === "true" ? " · de trás para frente" : "");
}

function mostrarPrevia(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const el = fonte.tipo === "video" ? document.createElement("video") : document.createElement("img");
  if (fonte.tipo === "video") { el.controls = true; el.muted = true; el.playsInline = true; el.loop = true; }
  el.src = url;
  els.previa.replaceChildren(el);
  els.previa.hidden = false;
}

/* ---------- servidor (servidor.py, local ou pelo túnel) ----------
   De onde vem o endereço, em ordem:
   1. link com ?servidor=…&k=…  (salvo no navegador)
   2. endereço digitado no painel ⚙ (salvo no navegador)
   3. config.json publicado junto com o site (o iniciar.sh --publico atualiza)
   4. o próprio servidor, quando a página é aberta por ele (localhost:8787)
   5. http://localhost:8787                                                  */
const LS = { manual: "fm_servidor_manual", chave: "fm_chave" };
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} },
};
let SERVIDOR = "";
let CHAVE = "";
let origemServidor = "";
let servidorOnline = false;
let statusServidor = null;
let avisoCapa = false;
const REDES = /instagram\.com|tiktok\.com|youtube\.com|youtu\.be|(^|\.)x\.com|twitter\.com|facebook\.com|fb\.watch|reddit\.com|redd\.it|pinterest\.|pin\.it|threads\.net|kwai|tumblr\.com|giphy\.com|tenor\.com|vimeo\.com|twitch\.tv|bsky\.app/i;

const limparUrl = (u) => (u || "").trim().replace(/\/+$/, "");

async function resolverServidor() {
  // 1. parâmetros do link (depois some da barra de endereço)
  const params = new URLSearchParams(location.search);
  if (params.has("servidor")) ls.set(LS.manual, limparUrl(params.get("servidor")));
  if (params.has("k")) ls.set(LS.chave, params.get("k"));
  if (params.has("servidor") || params.has("k")) history.replaceState(null, "", location.pathname);

  CHAVE = ls.get(LS.chave) || "";
  const manual = ls.get(LS.manual);
  if (manual) { SERVIDOR = manual; origemServidor = "manual"; return; }

  // aberto pelo próprio servidor (local ou pelo túnel): usa o mesmo endereço
  if (location.port === "8787" || /trycloudflare\.com$/.test(location.hostname)) {
    SERVIDOR = ""; origemServidor = "mesmo"; return;
  }

  try {
    const r = await fetch("config.json?t=" + Date.now(), { cache: "no-store" });
    if (r.ok) {
      const cfg = await r.json();
      if (cfg.servidor) { SERVIDOR = limparUrl(cfg.servidor); origemServidor = "config"; return; }
      if (cfg.servidor === "") { SERVIDOR = null; origemServidor = "desligado"; return; }
    }
  } catch {}
  SERVIDOR = "http://localhost:8787"; origemServidor = "local";
}

function api(caminho, params = {}) {
  const q = new URLSearchParams(params);
  if (CHAVE) q.set("k", CHAVE);
  const qs = q.toString();
  return SERVIDOR + caminho + (qs ? "?" + qs : "");
}

async function verificarServidor() {
  const badge = $("#badge-servidor");
  const nome = origemServidor === "mesmo" || origemServidor === "local" ? "Servidor local" : "Servidor";
  if (SERVIDOR === null) {
    servidorOnline = false;
    badge.textContent = "Servidor desligado agora: arquivos e links diretos funcionam, redes sociais não";
    badge.className = "badge off";
    return;
  }
  try {
    const r = await fetch(api("/api/status"), { cache: "no-store" });
    const s = await r.json();
    if (r.status === 403) throw new Error(s.erro);
    servidorOnline = !!s.ok;
    statusServidor = s;
    badge.textContent = `${nome} conectado` + (s.cookies ? ` · cookies: ${s.cookies}` : "");
    badge.className = "badge on";
  } catch (e) {
    servidorOnline = false;
    badge.textContent = e.message?.startsWith("Chave")
      ? "Chave de acesso inválida: clique para configurar"
      : `${nome} desligado: links de redes sociais não vão funcionar`;
    badge.className = "badge off";
  }
}

async function viaServidor(url) {
  status("Buscando a mídia pelo servidor… (pode levar alguns segundos)");
  const r = await fetch(api("/api/midia", { url }));
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(e.erro || "Falha no servidor (HTTP " + r.status + ")");
  }
  const blob = await r.blob();
  const nome = r.headers.get("X-Nome") || "midia";
  console.info("Mídia obtida via", r.headers.get("X-Origem"));
  avisoCapa = r.headers.get("X-Aviso") === "capa";
  return new File([blob], nome, { type: blob.type || adivinharTipo(nome) });
}

async function direto(url) {
  status("Baixando…");
  const r = await fetch(url, { mode: "cors" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const blob = await r.blob();
  const nome = decodeURIComponent(new URL(url).pathname.split("/").pop() || "midia");
  const tipo = blob.type && blob.type !== "application/octet-stream" ? blob.type : adivinharTipo(nome);
  if (!/^(image|video)\//.test(tipo)) throw new Error("O link não é de uma imagem ou vídeo.");
  return new File([blob], nome, { type: tipo });
}

async function carregarLink(url) {
  url = url.trim();
  if (!url) return;
  const ehRede = REDES.test(url);
  try {
    let arquivo;
    if (ehRede) {
      if (!servidorOnline) await verificarServidor();
      if (!servidorOnline) throw new Error("O servidor está desligado agora, e links de redes sociais precisam dele. Arquivos e links diretos de imagem/vídeo continuam funcionando.");
      arquivo = await viaServidor(url);
    } else {
      try { arquivo = await direto(url); }
      catch (e) {
        if (!servidorOnline) await verificarServidor();
        if (!servidorOnline) throw new Error("O site bloqueou o download pelo navegador e o servidor está desligado. Salve o arquivo e arraste aqui.");
        arquivo = await viaServidor(url);
      }
    }
    await carregarArquivo(arquivo);
    if (avisoCapa && fonte) {
      status("Só consegui a imagem de capa, não o vídeo. Veja o terminal do servidor e atualize o yt-dlp (rode o iniciar.sh de novo).", "aviso");
    }
  } catch (e) {
    console.error(e);
    status(e.message, "erro");
  }
}

/* ---------- desenhar quadros ---------- */
function desenhar(ctx, origem, w, h, lado) {
  ctx.clearRect(0, 0, lado, lado);
  if (opcoes.fundo === "cor") { ctx.fillStyle = els.corFundo.value; ctx.fillRect(0, 0, lado, lado); }
  const escala = opcoes.ajuste === "cover" ? Math.max(lado / w, lado / h) : Math.min(lado / w, lado / h);
  const dw = w * escala, dh = h * escala;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(origem, (lado - dw) / 2, (lado - dh) / 2, dw, dh);
}

function quadroGifEm(t) {
  const q = fonte.quadros;
  t = t % fonte.total;
  for (let i = q.length - 1; i >= 0; i--) if (q[i].inicio <= t) return q[i].img;
  return q[0].img;
}

function irPara(video, t) {
  return new Promise((ok) => {
    const fim = () => { video.removeEventListener("seeked", fim); ok(); };
    video.addEventListener("seeked", fim);
    video.currentTime = Math.min(t, video.duration - 0.01);
  });
}

/* ---------- gerar GIF ---------- */
async function gerar() {
  if (!fonte) return;
  els.gerar.disabled = true;
  els.progresso.hidden = false;
  els.barra.style.width = "0%";
  status("Gerando…");

  try {
    gifenc ??= await import(GIFENC_URL);
    const { GIFEncoder, quantize, applyPalette } = gifenc;

    const lado = opcoes.lado;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = lado;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const transparente = opcoes.fundo === "transparente";
    const estatica = fonte.tipo === "estatica";
    const fps = opcoes.fps;
    const ini = estatica ? 0 : trecho.ini;
    const dur = estatica ? 0 : trecho.fim - trecho.ini;
    const vel = +els.velocidade.value;
    const reverso = els.reverso.getAttribute("aria-pressed") === "true";
    // velocidade: cada quadro da figurinha avança "vel" vezes mais no tempo da fonte
    const total = estatica ? 1 : Math.max(1, Math.round((dur * fps) / vel));
    const atraso = Math.round(1000 / fps);
    const tempoFonte = (i) => {
      const passo = Math.min((i / fps) * vel, dur - 0.001);
      return reverso ? ini + dur - 0.001 - passo : ini + passo;
    };

    const gif = GIFEncoder();
    let primeiroPng = null;

    for (let i = 0; i < total; i++) {
      const t = tempoFonte(i);
      if (fonte.tipo === "estatica") desenhar(ctx, fonte.bitmap, fonte.w, fonte.h, lado);
      else if (fonte.tipo === "gif") desenhar(ctx, quadroGifEm(t), fonte.w, fonte.h, lado);
      else { await irPara(fonte.video, t); desenhar(ctx, fonte.video, fonte.w, fonte.h, lado); }

      if (i === 0) primeiroPng = await new Promise((r) => canvas.toBlob(r, "image/png"));

      const { data } = ctx.getImageData(0, 0, lado, lado);
      if (transparente) {
        const paleta = quantize(data, 256, { format: "rgba4444", oneBitAlpha: true });
        const indices = applyPalette(data, paleta, "rgba4444");
        const ti = paleta.findIndex((c) => c[3] === 0);
        gif.writeFrame(indices, lado, lado, {
          palette: paleta, delay: atraso, transparent: ti >= 0, transparentIndex: Math.max(ti, 0), dispose: 2,
        });
      } else {
        const paleta = quantize(data, 256);
        gif.writeFrame(applyPalette(data, paleta), lado, lado, { palette: paleta, delay: atraso });
      }

      els.barra.style.width = `${((i + 1) / total) * 100}%`;
      await proximoQuadro();
    }
    gif.finish();

    let webpBlob = null;
    if (estatica) webpBlob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.85));

    mostrarResultado(new Blob([gif.bytes()], { type: "image/gif" }), primeiroPng, webpBlob, total);
    status("Figurinha gerada!", "ok");
    // som (som.js): recorta o áudio e monta MP4/WebP/OGG pelo servidor
    if (typeof aposGerar === "function") {
      await aposGerar(resultado, { ini, dur, vel, reverso, estatica, duracaoFinal: estatica ? 0 : total / fps });
    }
  } catch (e) {
    console.error(e);
    status("Erro ao gerar: " + (e.message || e), "erro");
  } finally {
    els.gerar.disabled = !fonte;
    setTimeout(() => (els.progresso.hidden = true), 600);
  }
}

function mostrarResultado(blob, png, webpBlob, quadros) {
  const nome = `figurinha_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.gif`;
  resultado = { blob, url: URL.createObjectURL(blob), nome, png, webpBlob };
  if (typeof limparSaidasSom === "function") limparSaidasSom();

  els.img.src = resultado.url;
  els.img.hidden = false;
  els.vazio.hidden = true;
  els.info.textContent = `${opcoes.lado}×${opcoes.lado} · ${quadros} quadro${quadros > 1 ? "s" : ""} · ${kb(blob.size)}` +
    (blob.size > 2.5 * 1024 * 1024 ? " · pesado: reduza duração, fps ou tamanho" : "");

  els.baixar.disabled = false;
  els.copiar.disabled = false;

  const arquivo = new File([blob], nome, { type: "image/gif" });
  const podeCompartilhar = !!navigator.canShare?.({ files: [arquivo] });
  els.compartilhar.hidden = !podeCompartilhar;
  els.compartilhar.disabled = !podeCompartilhar;

  els.baixarWebp.hidden = !webpBlob;
  els.baixarWebp.disabled = !webpBlob;

  adicionarRecente(resultado);
}

function adicionarRecente(r) {
  const img = document.createElement("img");
  img.src = r.url;
  img.title = r.nome;
  img.alt = "Figurinha recente";
  img.onclick = () => {
    resultado = r;
    if (typeof limparSaidasSom === "function") limparSaidasSom();
    els.img.src = r.url;
    els.info.textContent = `${r.nome} · ${kb(r.blob.size)}`;
    els.baixarWebp.hidden = els.baixarWebp.disabled = !r.webpBlob;
  };
  els.recentes.prepend(img);
  els.recentesWrap.hidden = false;
}

/* ---------- ações do resultado ---------- */
function baixar(blob, nome) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

els.baixar.onclick = () => resultado && baixar(resultado.blob, resultado.nome);
els.baixarWebp.onclick = () => resultado?.webpBlob && baixar(resultado.webpBlob, resultado.nome.replace(".gif", ".webp"));

els.compartilhar.onclick = async () => {
  if (!resultado) return;
  try {
    await navigator.share({ files: [new File([resultado.blob], resultado.nome, { type: "image/gif" })] });
  } catch (e) { if (e.name !== "AbortError") status("Não foi possível compartilhar: " + e.message, "erro"); }
};

els.copiar.onclick = async () => {
  if (!resultado?.png) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": resultado.png })]);
    status("Quadro copiado (imagem parada). Para a figurinha animada, use Baixar e arraste o arquivo.", "ok");
  } catch (e) { status("O navegador bloqueou a cópia: " + e.message, "erro"); }
};

// Arrastar a figurinha para fora: no Chrome/Edge, soltar na área de trabalho salva o arquivo
els.img.addEventListener("dragstart", (e) => {
  if (!resultado) return;
  e.dataTransfer.setData("DownloadURL", `image/gif:${resultado.nome}:${resultado.url}`);
});

/* ---------- eventos de entrada ---------- */
els.arquivo.onchange = () => els.arquivo.files[0] && carregarArquivo(els.arquivo.files[0]);
els.formLink.onsubmit = (e) => { e.preventDefault(); carregarLink(els.link.value); };
els.dropzone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); els.arquivo.click(); } });

["dragenter", "dragover"].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault();
  els.dropzone.classList.add("arrastando");
}));
["dragleave", "drop"].forEach((ev) => document.addEventListener(ev, (e) => {
  if (ev === "dragleave" && e.relatedTarget) return;
  els.dropzone.classList.remove("arrastando");
}));
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  if (dt.files.length) return carregarArquivo(dt.files[0]);
  const url = (dt.getData("text/uri-list") || dt.getData("text/plain")).split("\n")[0];
  if (url) { els.link.value = url; carregarLink(url); }
});

document.addEventListener("paste", (e) => {
  if (e.target === els.link) {
    // colou no campo: carrega depois que o texto entrar
    setTimeout(() => carregarLink(els.link.value), 0);
    return;
  }
  const arquivo = [...(e.clipboardData?.files || [])][0];
  if (arquivo) { e.preventDefault(); return carregarArquivo(arquivo); }
  const texto = e.clipboardData?.getData("text/plain")?.trim();
  if (texto && /^https?:\/\//i.test(texto)) { e.preventDefault(); els.link.value = texto; carregarLink(texto); }
});

// trecho: aplica ao sair do campo ou com Enter
[["ini", els.tIni], ["fim", els.tFim]].forEach(([qual, input]) => {
  input.addEventListener("change", () => lerCampoTrecho(qual));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
});
document.querySelectorAll("[data-marcar]").forEach((b) => b.addEventListener("click", () => {
  const v = els.previa.querySelector("video");
  if (!v) return;
  const qual = b.dataset.marcar;
  (qual === "ini" ? els.tIni : els.tFim).value = mmss(v.currentTime);
  lerCampoTrecho(qual);
}));
els.testarTrecho.addEventListener("click", () => {
  const v = els.previa.querySelector("video");
  if (!v) return;
  v.loop = false;
  v.currentTime = trecho.ini;
  v.playbackRate = velocidade();
  const parar = () => {
    if (v.currentTime >= trecho.fim) { v.pause(); v.removeEventListener("timeupdate", parar); v.loop = true; }
  };
  v.addEventListener("timeupdate", parar);
  v.play();
});
els.velocidade.oninput = atualizarTempo;
els.reverso.onclick = () => {
  els.reverso.setAttribute("aria-pressed", els.reverso.getAttribute("aria-pressed") === "true" ? "false" : "true");
  atualizarTempo();
};
els.gerar.onclick = gerar;

document.querySelectorAll(".chips[data-campo]").forEach((grupo) => {
  grupo.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    grupo.querySelectorAll("button").forEach((x) => x.classList.toggle("ativo", x === b));
    const v = b.dataset.v;
    opcoes[grupo.dataset.campo] = isNaN(v) ? v : +v;
  });
});
resolverServidor().then(verificarServidor);

/* ---------- painel ⚙ do servidor ---------- */
const painel = $("#painel-servidor");
$("#badge-servidor").addEventListener("click", () => {
  $("#cfg-servidor").value = ls.get(LS.manual) || "";
  $("#cfg-chave").value = ls.get(LS.chave) || "";
  $("#cfg-atual").textContent = SERVIDOR === null ? "desligado (config.json)"
    : (SERVIDOR || location.origin) + ` · origem: ${origemServidor}`;
  painel.showModal();
});
$("#cfg-salvar").addEventListener("click", async (e) => {
  e.preventDefault();
  ls.set(LS.manual, limparUrl($("#cfg-servidor").value));
  ls.set(LS.chave, $("#cfg-chave").value.trim());
  painel.close();
  await resolverServidor(); await verificarServidor();
});
$("#cfg-auto").addEventListener("click", async (e) => {
  e.preventDefault();
  ls.set(LS.manual, "");
  painel.close();
  await resolverServidor(); await verificarServidor();
});
$("#cfg-fechar").addEventListener("click", () => painel.close());
els.corFundo.oninput = () => document.querySelector('[data-campo="fundo"] [data-v="cor"]').click();
