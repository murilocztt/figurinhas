/* Figurinha Maker - tudo roda no navegador.
   render.js desenha os quadros; som.js cuida do som. Codificador de GIF: gifenc (jsDelivr). */

const GIFENC_URL = "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js";
const RECORTE_URL = "https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm";
const LIMITE_VIDEO_MIN = 10; // vídeos mais longos são recusados (o servidor tem a mesma trava)
const LIMITE_ARQUIVO_MB = 300;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const els = {
  palco: $("#palco"), dropzone: $("#dropzone"), arquivo: $("#arquivo"), formLink: $("#form-link"), link: $("#link"),
  previa: $("#previa"), carregando: $("#carregando"), carregandoTxt: $("#carregando-txt"), chatHora: $("#chat-bolha"),
  status: $("#status"), gerar: $("#gerar"), gerarTxt: $(".gerar-txt"), barra: $("#barra"), resumo: $("#resumo"),
  grupoTempo: $("#grupo-tempo"), tempoVazio: $("#tempo-vazio"), campoTrecho: $("#campo-trecho"),
  trilho: $("#trilho"), trilhoSel: $("#trilho-sel"), trilhoCursor: $("#trilho-cursor"),
  tIni: $("#t-ini"), tFim: $("#t-fim"), outTrecho: $("#out-trecho"), notaTrecho: $("#nota-trecho"),
  corFundo: $("#cor-fundo"), texto: $("#texto"), textoTam: $("#texto-tam"), zoom: $("#zoom"),
  removerFundo: $("#remover-fundo"), notaRecorte: $("#nota-recorte"),
  resultado: $("#resultado"), img: $("#img-resultado"), info: $("#info-resultado"),
  baixar: $("#baixar"), compartilhar: $("#compartilhar"), baixarWebp: $("#baixar-webp"), copiar: $("#copiar"),
  recentesWrap: $("#recentes-wrap"), recentes: $("#recentes"),
};

/* Fonte atual:
   { tipo: "estatica", bitmap, original?, w, h }
   { tipo: "gif", quadros: [{ img, inicio, dur }], total, w, h }
   { tipo: "video", video, total, w, h } */
let fonte = null;
let resultado = null; // { blob, url, nome, png, webpBlob, quadros, fps }
let gifenc = null;
let gerando = false;

/* ---------- utilidades ---------- */
function status(msg, tipo = "") {
  els.status.textContent = msg;
  els.status.className = "status " + tipo;
}
const fmt = (n) => n.toFixed(1).replace(".", ",") + " s";
const kb = (b) => (b < 1024 * 1024 ? (b / 1024).toFixed(0) + " KB" : (b / 1048576).toFixed(1).replace(".", ",") + " MB");
const proximoQuadro = () => new Promise((r) => requestAnimationFrame(() => r()));
const carregando = (txt) => { els.carregando.hidden = !txt; if (txt) els.carregandoTxt.textContent = txt; };

function limparFonte() {
  if (fonte?.tipo === "gif") fonte.quadros.forEach((q) => q.img.close?.());
  if (fonte?.tipo === "estatica") { fonte.bitmap.close?.(); fonte.original?.close?.(); }
  if (fonte?.url) URL.revokeObjectURL(fonte.url);
  if (fonte?.video) fonte.video.pause();
  fonte = null;
  cachePrevia = null;
  els.grupoTempo.hidden = true;
  els.tempoVazio.hidden = false;
  els.gerar.disabled = true;
  els.removerFundo.disabled = true;
}

/* ---------- carregar entrada ---------- */
async function carregarArquivo(arquivo) {
  limparFonte();
  carregando("Abrindo…");
  status("");
  try {
    const tipo = arquivo.type || adivinharTipo(arquivo.name);
    if (arquivo.size > LIMITE_ARQUIVO_MB * 1024 * 1024) {
      throw new Error(`Esse arquivo tem ${kb(arquivo.size)}. O limite é ${LIMITE_ARQUIVO_MB} MB: corte o trecho que você quer antes.`);
    }
    if (tipo.startsWith("video/")) await carregarVideo(arquivo);
    else if (tipo === "image/gif" || tipo === "image/webp" || tipo === "image/apng") await carregarAnimada(arquivo, tipo);
    else if (tipo.startsWith("image/")) await carregarEstatica(arquivo);
    else throw new Error("Esse arquivo não é imagem nem vídeo. Use PNG, JPG, GIF, WebP, MP4, WebM ou MOV.");

    fonte.arquivo = arquivo;
    ED.panX = ED.panY = 0;
    els.palco.dataset.vazio = "false";
    els.previa.hidden = false;
    els.dropzone.hidden = true;
    els.gerar.disabled = false;
    els.removerFundo.disabled = fonte.tipo !== "estatica";
    $("#tocar-previa").disabled = false;
    if (typeof aoMudarFonte === "function") aoMudarFonte();
    reiniciarPrevia();
    atualizarResumo();
    if (fonte.tipo !== "estatica" && fonte.total > limiteFigurinha() * ED.vel) {
      status(`O ${fonte.tipo === "video" ? "vídeo" : "GIF"} tem ${mmss(fonte.total)}. Escolha o trecho na aba Tempo.`, "aviso");
      abrirAba("aba-tempo");
    }
  } catch (e) {
    console.error(e);
    limparFonte();
    voltarAoVazio();
    status(e.message || "Não consegui abrir esse arquivo.", "erro");
  } finally {
    carregando("");
  }
}

function voltarAoVazio() {
  els.palco.dataset.vazio = "true";
  els.previa.hidden = true;
  els.dropzone.hidden = false;
  $("#tocar-previa").disabled = true;
  els.resumo.textContent = "";
}

function adivinharTipo(nome = "") {
  const ext = nome.split(".").pop().toLowerCase();
  return { gif: "image/gif", webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
           mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4" }[ext] || "";
}

async function carregarEstatica(arquivo) {
  const bitmap = await createImageBitmap(arquivo);
  fonte = { tipo: "estatica", bitmap, w: bitmap.width, h: bitmap.height };
}

async function carregarAnimada(arquivo, tipo) {
  // ImageDecoder (Chrome/Edge/Opera) lê cada quadro do GIF/WebP animado
  if (!("ImageDecoder" in window)) {
    await carregarEstatica(arquivo);
    status("Seu navegador só lê o primeiro quadro de GIFs. No Chrome ou Edge a animação funciona.", "aviso");
    return;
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
  configurarTempo();
}

async function carregarVideo(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
  await new Promise((ok, erro) => {
    video.onloadeddata = ok;
    video.onerror = () => erro(new Error("O navegador não abre esse formato de vídeo. Tente MP4 ou WebM."));
  });
  if (video.duration > LIMITE_VIDEO_MIN * 60) {
    URL.revokeObjectURL(url);
    throw new Error(`Esse vídeo tem ${mmss(video.duration)}. O limite é ${LIMITE_VIDEO_MIN} minutos: corte o trecho que você quer antes de mandar.`);
  }
  fonte = { tipo: "video", video, url, total: video.duration, w: video.videoWidth, h: video.videoHeight };
  configurarTempo();
}

/* ---------- tempo ---------- */
// figurinha final: até 10 s; com som e animada, até 5 s (limite do WhatsApp)
const limiteFigurinha = () => (typeof somLimite === "function" ? somLimite() : 10);
let trecho = { ini: 0, fim: 0 };
// o que a pessoa escolheu; "trecho" é isso cortado pelo limite atual (volta a crescer se o limite aumentar)
let trechoPedido = null;
const ehAnimada = () => fonte && fonte.tipo !== "estatica";
const fatorDirecao = () => (ED.direcao === "bumerangue" ? 2 : 1);
const maxTrecho = () => (limiteFigurinha() * ED.vel) / fatorDirecao(); // em 2× cabem 20 s do vídeo

// duração do GIF (0 = um quadro só)
function duracaoGif() {
  if (!fonte) return 0;
  if (!ehAnimada()) return temAnimacaoPropria() ? loopEstatico() : 0;
  return ((trecho.fim - trecho.ini) / ED.vel) * fatorDirecao();
}

// tempo da fonte que aparece no instante t da figurinha
function tempoFonte(t) {
  const dur = trecho.fim - trecho.ini;
  let u = t * ED.vel;
  if (ED.direcao === "bumerangue") { u %= 2 * dur; if (u > dur) u = 2 * dur - u; }
  u = Math.min(Math.max(u, 0), dur - 0.001);
  return ED.direcao === "reverso" ? trecho.ini + dur - 0.001 - u : trecho.ini + u;
}

function parseTempo(txt) {
  const partes = String(txt).trim().replace(",", ".").split(":");
  if (!partes.length || partes.some((p) => p === "" || isNaN(p))) return NaN;
  return partes.reduce((acc, p) => acc * 60 + +p, 0); // aceita 75, 1:15, 1:15.5
}

function mmss(t) {
  t = Math.round(t * 10) / 10;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = (s % 1 ? s.toFixed(1) : String(s)).padStart(s % 1 ? 4 : 2, "0");
  return `${m}:${ss}`.replace(".", ",");
}

function configurarTempo() {
  els.grupoTempo.hidden = false;
  els.tempoVazio.hidden = true;
  trechoPedido = { ini: 0, fim: fonte.total };
  atualizarTempo();
  desenharMiniaturas();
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
  if (qual === "ini" && trecho.fim <= t) trecho.fim = t + antes;
  const pedido = trecho.fim - trecho.ini;
  ajustarTrecho(qual);
  trechoPedido = { ...trecho };
  if (pedido - (trecho.fim - trecho.ini) > 0.05) avisarLimite();
  atualizarTempo();
  reiniciarPrevia();
}

function avisarLimite() {
  const motivos = [`a figurinha vai até ${limiteFigurinha()} s` + (limiteFigurinha() < 10 ? " quando tem som" : "")];
  if (ED.direcao === "bumerangue") motivos.push("o bumerangue toca o trecho duas vezes");
  status(`Cabem ${fmt(Math.min(maxTrecho(), fonte.total))} do ${fonte.tipo === "video" ? "vídeo" : "GIF"}: ${motivos.join(" e ")}.` +
    (ED.vel < 2 ? " Em velocidade maior cabe mais." : ""), "aviso");
}

function atualizarTempo(fixo = "ini") {
  if (!ehAnimada()) { atualizarResumo(); return; }
  if (trechoPedido) trecho = { ...trechoPedido };
  ajustarTrecho(fixo);
  if (document.activeElement !== els.tIni) els.tIni.value = mmss(trecho.ini);
  if (document.activeElement !== els.tFim) els.tFim.value = mmss(trecho.fim);
  els.tIni.classList.remove("invalido"); els.tFim.classList.remove("invalido");

  const dur = trecho.fim - trecho.ini;
  els.outTrecho.textContent = fmt(dur);
  const cabe = fonte.total <= maxTrecho();
  els.notaTrecho.textContent = cabe
    ? `O ${fonte.tipo === "video" ? "vídeo" : "GIF"} inteiro cabe na figurinha. Arraste as pontas para cortar.`
    : `Tem ${mmss(fonte.total)} no total. Cabem até ${fmt(maxTrecho())} nesta velocidade: arraste a janela ou digite os tempos.`;
  const T = fonte.total;
  els.trilhoSel.style.left = (trecho.ini / T) * 100 + "%";
  els.trilhoSel.style.width = ((trecho.fim - trecho.ini) / T) * 100 + "%";
  atualizarResumo();
}

/* linha do tempo: miniaturas + janela arrastável */
async function desenharMiniaturas() {
  const alvo = fonte;
  const n = 10;
  const cv = document.createElement("canvas");
  const h = 56, w = Math.round((h * fonte.w) / fonte.h) || h;
  cv.width = w * n; cv.height = h;
  const c = cv.getContext("2d");
  els.trilho.style.backgroundImage = "";
  if (fonte.tipo === "gif") {
    for (let i = 0; i < n; i++) c.drawImage(quadroGifEm(((i + 0.5) / n) * fonte.total), i * w, 0, w, h);
  } else {
    const v = document.createElement("video");
    v.muted = true; v.src = fonte.url; v.preload = "auto";
    await new Promise((ok) => { v.onloadeddata = ok; v.onerror = ok; });
    for (let i = 0; i < n; i++) {
      if (fonte !== alvo) return;
      await irPara(v, ((i + 0.5) / n) * fonte.total);
      c.drawImage(v, i * w, 0, w, h);
    }
    v.removeAttribute("src"); v.load();
  }
  if (fonte !== alvo) return;
  els.trilho.style.backgroundImage = `url(${cv.toDataURL("image/jpeg", 0.7)})`;
  els.trilho.style.backgroundSize = "100% 100%";
}

function arrastavel(janela, trilhoEl, obterJanela, aplicar) {
  // arrasta a janela inteira ou uma das alças; obterJanela() => {ini, fim, total}
  janela.addEventListener("pointerdown", (e) => {
    const alca = e.target.dataset.alca || "meio";
    const r = trilhoEl.getBoundingClientRect();
    const j0 = obterJanela();
    const x0 = e.clientX;
    janela.setPointerCapture(e.pointerId);
    janela.classList.add("arrastando");
    const mover = (ev) => {
      const dt = ((ev.clientX - x0) / r.width) * j0.total;
      if (alca === "ini") aplicar({ ini: j0.ini + dt, fim: j0.fim }, "ini");
      else if (alca === "fim") aplicar({ ini: j0.ini, fim: j0.fim + dt }, "fim");
      else {
        const d = j0.fim - j0.ini;
        const ini = Math.min(Math.max(0, j0.ini + dt), j0.total - d);
        aplicar({ ini, fim: ini + d }, "meio");
      }
    };
    const soltar = () => {
      janela.removeEventListener("pointermove", mover);
      janela.classList.remove("arrastando");
      aplicar(null, "fim-arraste");
    };
    janela.addEventListener("pointermove", mover);
    janela.addEventListener("pointerup", soltar, { once: true });
    janela.addEventListener("pointercancel", soltar, { once: true });
    e.preventDefault();
  });
  janela.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const j = obterJanela();
    const passo = (e.shiftKey ? 1 : 0.1) * (e.key === "ArrowLeft" ? -1 : 1);
    const d = j.fim - j.ini;
    const ini = Math.min(Math.max(0, j.ini + passo), j.total - d);
    aplicar({ ini, fim: ini + d }, "meio");
    aplicar(null, "fim-arraste");
  });
}

arrastavel(els.trilhoSel, els.trilho, () => ({ ...trecho, total: fonte.total }), (j, qual) => {
  if (!j) return reiniciarPrevia();
  trecho = j;
  ajustarTrecho(qual === "fim" ? "fim" : "ini");
  trechoPedido = { ...trecho };
  atualizarTempo(qual === "fim" ? "fim" : "ini");
  if (fonte.tipo === "video") fonte.video.currentTime = qual === "fim" ? trecho.fim : trecho.ini;
});
els.trilho.addEventListener("pointerdown", (e) => {
  if (e.target !== els.trilho || !ehAnimada()) return;
  const r = els.trilho.getBoundingClientRect();
  const centro = ((e.clientX - r.left) / r.width) * fonte.total;
  const d = trecho.fim - trecho.ini;
  trecho = { ini: Math.max(0, centro - d / 2), fim: Math.max(0, centro - d / 2) + d };
  ajustarTrecho();
  trechoPedido = { ...trecho };
  atualizarTempo();
  reiniciarPrevia();
});

function atualizarResumo() {
  if (!fonte) { els.resumo.textContent = ""; return; }
  const D = duracaoGif();
  const somTxt = typeof somAtivo === "function" && somAtivo() ? ", com som" : "";
  if (!D) {
    els.resumo.textContent = fonte.tipo === "estatica" && somTxt
      ? `Imagem parada com som de ${fmt(duracaoSomEstatica())}`
      : "Imagem parada, sem animação";
    return;
  }
  if (fonte.tipo === "estatica") {
    const s = duracaoSomEstatica?.() || 0;
    els.resumo.textContent = `Animação de ${fmt(D)} em loop` + (s ? `, com som de ${fmt(s)}` : "");
    return;
  }
  els.resumo.textContent = `${fmt(D)}, ${ED.fps} quadros por segundo${somTxt}`;
}

/* ---------- prévia ao vivo ---------- */
const ctxPrevia = els.previa.getContext("2d");
let previaInicio = performance.now();
let cachePrevia = null; // quadros prontos para tocar ao contrário / bumerangue

function reiniciarPrevia() {
  previaInicio = performance.now();
  if (fonte?.tipo === "video") {
    fonte.video.currentTime = trecho.ini;
    fonte.video.playbackRate = ED.vel;
  }
  if (ehAnimada() && ED.direcao !== "normal") prepararCachePrevia();
}

let cacheTimer = null;
function prepararCachePrevia() {
  if (fonte?.tipo !== "video") return;
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(async () => {
    const chave = `${trecho.ini}|${trecho.fim}|${ED.fps}`;
    if (cachePrevia?.chave === chave) return;
    const alvo = fonte;
    const v = document.createElement("video");
    v.muted = true; v.src = fonte.url;
    await new Promise((ok) => { v.onloadeddata = ok; v.onerror = ok; });
    const n = Math.max(2, Math.round((trecho.fim - trecho.ini) * Math.min(ED.fps, 12)));
    const lado = 256;
    const esc = Math.min(1, lado / Math.max(fonte.w, fonte.h));
    const quadros = [];
    for (let i = 0; i < n; i++) {
      if (fonte !== alvo || `${trecho.ini}|${trecho.fim}|${ED.fps}` !== chave) return;
      const t = trecho.ini + ((trecho.fim - trecho.ini) * i) / n;
      await irPara(v, t);
      quadros.push({ t, img: await createImageBitmap(v, { resizeWidth: Math.round(fonte.w * esc), resizeHeight: Math.round(fonte.h * esc) }) });
    }
    cachePrevia?.quadros.forEach((q) => q.img.close());
    cachePrevia = { chave, quadros };
  }, 250);
}

function quadroCache(ts) {
  const q = cachePrevia.quadros;
  let melhor = q[0];
  for (const x of q) if (Math.abs(x.t - ts) < Math.abs(melhor.t - ts)) melhor = x;
  return melhor.img;
}

function loopPrevia(agora) {
  requestAnimationFrame(loopPrevia);
  if (!fonte || gerando || document.hidden) return;
  const D = duracaoGif();
  // o tempo anda em degraus de 1/fps, como no GIF final
  let t = D ? ((agora - previaInicio) / 1000) % D : 0;
  if (D) t = Math.floor(t * ED.fps) / ED.fps;
  let origem;
  if (fonte.tipo === "estatica") origem = fonte.bitmap;
  else if (fonte.tipo === "gif") origem = quadroGifEm(tempoFonte(t));
  else {
    const v = fonte.video;
    const chave = `${trecho.ini}|${trecho.fim}|${ED.fps}`;
    if (ED.direcao !== "normal" && cachePrevia?.chave === chave) {
      if (!v.paused) v.pause();
      origem = quadroCache(tempoFonte(t));
    } else {
      // para frente: o próprio vídeo tocando em loop no trecho
      if (v.paused) v.play().catch(() => {});
      if (v.currentTime >= trecho.fim - 0.02 || v.currentTime < trecho.ini - 0.3) {
        v.currentTime = trecho.ini;
        previaInicio = agora;
      }
      origem = v;
      t = Math.max(0, (v.currentTime - trecho.ini) / ED.vel);
    }
    els.trilhoCursor.style.left = (tempoFonte(t) / fonte.total) * 100 + "%";
  }
  if (fonte.tipo === "gif") els.trilhoCursor.style.left = (tempoFonte(t) / fonte.total) * 100 + "%";
  desenharFigurinha(ctxPrevia, 512, t, D, origem, fonte.w, fonte.h);
}
requestAnimationFrame(loopPrevia);

/* arrastar na prévia: o texto (se tocar nele) ou o enquadramento */
els.previa.addEventListener("pointerdown", (e) => {
  if (!fonte) return;
  const r = els.previa.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  const c = caixaTexto;
  const noTexto = c && fx >= c.x && fx <= c.x + c.w && fy >= c.y && fy <= c.y + c.h;
  const ini = noTexto ? { x: ED.texto.x, y: ED.texto.y } : { x: ED.panX, y: ED.panY };
  els.previa.setPointerCapture(e.pointerId);
  els.previa.classList.add("arrastando");
  const mover = (ev) => {
    const dx = (ev.clientX - e.clientX) / r.width, dy = (ev.clientY - e.clientY) / r.height;
    if (noTexto) {
      ED.texto.x = Math.min(0.95, Math.max(0.05, ini.x + dx));
      ED.texto.y = Math.min(0.97, Math.max(0.03, ini.y + dy));
    } else { ED.panX = ini.x + dx; ED.panY = ini.y + dy; }
  };
  const soltar = () => {
    els.previa.removeEventListener("pointermove", mover);
    els.previa.classList.remove("arrastando");
    marcarDesatualizado();
  };
  els.previa.addEventListener("pointermove", mover);
  els.previa.addEventListener("pointerup", soltar, { once: true });
  els.previa.addEventListener("pointercancel", soltar, { once: true });
});
els.previa.addEventListener("wheel", (e) => {
  if (!fonte) return;
  e.preventDefault();
  ED.zoom = Math.min(3, Math.max(0.5, ED.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
  els.zoom.value = ED.zoom;
  marcarDesatualizado();
}, { passive: false });

/* ---------- servidor (servidor.py, local ou pelo túnel) ----------
   De onde vem o endereço, em ordem:
   1. link com ?servidor=…&k=…  (salvo no navegador)
   2. endereço digitado no painel do servidor (salvo no navegador)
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
  const params = new URLSearchParams(location.search);
  if (params.has("servidor")) ls.set(LS.manual, limparUrl(params.get("servidor")));
  if (params.has("k")) ls.set(LS.chave, params.get("k"));
  if (params.has("servidor") || params.has("k")) history.replaceState(null, "", location.pathname);

  CHAVE = ls.get(LS.chave) || "";
  const manual = ls.get(LS.manual);
  if (manual) { SERVIDOR = manual; origemServidor = "manual"; return; }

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

function mostrarServidor(estado, texto, dica) {
  const b = $("#badge-servidor");
  b.dataset.estado = estado;
  $("#servidor-texto").textContent = texto;
  b.title = dica + " Clique para configurar.";
}

async function verificarServidor() {
  if (SERVIDOR === null) {
    servidorOnline = false;
    mostrarServidor("off", "Servidor desligado", "Arquivos e links diretos funcionam. Links de redes sociais e a biblioteca de sons voltam quando o servidor ligar.");
    return;
  }
  try {
    const r = await fetch(api("/api/status"), { cache: "no-store" });
    const s = await r.json();
    if (r.status === 403) throw new Error(s.erro);
    servidorOnline = !!s.ok;
    statusServidor = s;
    mostrarServidor("on", "Servidor ligado", "Links de redes sociais, biblioteca de sons e MP4 com som disponíveis.");
  } catch (e) {
    servidorOnline = false;
    if (e.message?.startsWith("Chave")) mostrarServidor("off", "Chave inválida", "A chave de acesso não confere.");
    else mostrarServidor("off", "Servidor desligado", "Links de redes sociais e a biblioteca de sons precisam dele.");
  }
}

async function viaServidor(url) {
  carregando("Buscando pelo servidor…");
  const r = await fetch(api("/api/midia", { url }));
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(e.erro || "O servidor não conseguiu buscar esse link (HTTP " + r.status + ").");
  }
  const blob = await r.blob();
  const nome = r.headers.get("X-Nome") || "midia";
  avisoCapa = r.headers.get("X-Aviso") === "capa";
  return new File([blob], nome, { type: blob.type || adivinharTipo(nome) });
}

async function direto(url) {
  carregando("Baixando…");
  const r = await fetch(url, { mode: "cors" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const blob = await r.blob();
  const nome = decodeURIComponent(new URL(url).pathname.split("/").pop() || "midia");
  const tipo = blob.type && blob.type !== "application/octet-stream" ? blob.type : adivinharTipo(nome);
  if (!/^(image|video)\//.test(tipo)) throw new Error("Esse link não leva a uma imagem ou vídeo.");
  return new File([blob], nome, { type: tipo });
}

async function carregarLink(url) {
  url = url.trim();
  if (!url) return;
  try {
    let arquivo;
    if (REDES.test(url)) {
      if (!servidorOnline) await verificarServidor();
      if (!servidorOnline) throw new Error("Links de redes sociais precisam do servidor, que está desligado agora. Baixe o vídeo e solte o arquivo aqui.");
      arquivo = await viaServidor(url);
    } else {
      try { arquivo = await direto(url); }
      catch {
        if (!servidorOnline) await verificarServidor();
        if (!servidorOnline) throw new Error("Esse site não deixa baixar pelo navegador e o servidor está desligado. Salve o arquivo e solte aqui.");
        arquivo = await viaServidor(url);
      }
    }
    await carregarArquivo(arquivo);
    if (avisoCapa && fonte) status("Só veio a imagem de capa, não o vídeo. Atualize o yt-dlp rodando o iniciar.sh de novo.", "aviso");
  } catch (e) {
    console.error(e);
    status(e.message, "erro");
  } finally {
    carregando("");
  }
}

/* ---------- quadros da fonte ---------- */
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

/* ---------- tirar o fundo ---------- */
els.removerFundo.addEventListener("click", async () => {
  if (fonte?.tipo !== "estatica") return;
  if (fonte.original) { // desfazer
    fonte.bitmap.close?.();
    fonte.bitmap = fonte.original;
    fonte.original = null;
    els.removerFundo.textContent = "Tirar o fundo da imagem";
    marcarDesatualizado();
    return;
  }
  els.removerFundo.disabled = true;
  carregando("Carregando o recorte…");
  try {
    const { removeBackground } = await import(RECORTE_URL);
    const blob = await removeBackground(fonte.arquivo, {
      model: "isnet_quint8",
      output: { format: "image/png" },
      progress: (chave, atual, total) => {
        if (chave.startsWith("fetch")) carregando(`Baixando o modelo ${Math.round((atual / total) * 100)}%`);
        else carregando("Recortando…");
      },
    });
    fonte.original = fonte.bitmap;
    fonte.bitmap = await createImageBitmap(blob);
    els.removerFundo.textContent = "Voltar o fundo original";
    if (ED.borda === 0) escolherNoGrupo("borda", "0.03");
    status("Fundo removido. Coloquei um contorno de adesivo; dá para mudar ali embaixo.", "ok");
    marcarDesatualizado();
  } catch (e) {
    console.error(e);
    status("Não consegui tirar o fundo: " + (e.message || e), "erro");
  } finally {
    carregando("");
    els.removerFundo.disabled = false;
  }
});

/* ---------- cores do GIF ----------
   O GIF só tem 256 cores por quadro. A paleta sai das cores reais (RGB 5-6-5, sem gastar cor com a
   transparência) e um pontilhado ordenado leve esconde os degraus entre tons vizinhos: sem ele, rostos e
   fundos lisos viram manchas. O pontilhado ordenado é estável de um quadro para o outro (não "ferve"). */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);
function quantizarQuadro(data, lado, transparente) {
  const { quantize } = gifenc;
  const n = lado * lado;
  let amostra = data;
  if (transparente) {
    amostra = new Uint8Array(n * 4);
    let k = 0;
    for (let i = 0; i < n * 4; i += 4) {
      if (data[i + 3] < 128) continue;
      amostra[k] = data[i]; amostra[k + 1] = data[i + 1]; amostra[k + 2] = data[i + 2]; amostra[k + 3] = 255;
      k += 4;
    }
    amostra = amostra.subarray(0, k);
  }
  const paleta = amostra.length ? quantize(amostra, transparente ? 255 : 256, { format: "rgb565" }) : [[0, 0, 0]];
  const nc = paleta.length;
  const pr = new Int32Array(nc), pg = new Int32Array(nc), pb = new Int32Array(nc);
  paleta.forEach((c, i) => { pr[i] = c[0]; pg[i] = c[1]; pb[i] = c[2]; });
  // passo típico entre cores vizinhas da paleta = força do pontilhado
  const viz = [];
  for (let i = 0; i < nc; i++) {
    let m = Infinity;
    for (let j = 0; j < nc; j++) if (j !== i) {
      const d = (pr[i] - pr[j]) ** 2 + (pg[i] - pg[j]) ** 2 + (pb[i] - pb[j]) ** 2;
      if (d < m) m = d;
    }
    viz.push(Math.sqrt(m));
  }
  viz.sort((a, b) => a - b);
  const forca = Math.min(18, (viz[viz.length >> 1] || 0) * 1.1);
  const cache = new Int16Array(1 << 18).fill(-1);
  const ti = transparente ? nc : -1;
  if (transparente) paleta.push([0, 0, 0]);
  const indices = new Uint8Array(n);
  for (let y = 0, p = 0; y < lado; y++) {
    for (let x = 0; x < lado; x++, p++) {
      const o = p * 4;
      if (transparente && data[o + 3] < 128) { indices[p] = ti; continue; }
      const d = BAYER[((y & 3) << 2) | (x & 3)] * forca;
      let r = data[o] + d, g = data[o + 1] + d, b = data[o + 2] + d;
      r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
      const chave = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let idx = cache[chave];
      if (idx < 0) {
        let melhor = Infinity;
        for (let i = 0; i < nc; i++) {
          const dr = pr[i] - r, dg = pg[i] - g, db = pb[i] - b;
          const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
          if (dist < melhor) { melhor = dist; idx = i; }
        }
        cache[chave] = idx;
      }
      indices[p] = idx;
    }
  }
  return { paleta, indices, ti };
}

/* ---------- gerar GIF ---------- */
async function gerar() {
  if (!fonte || gerando) return;
  gerando = true;
  els.gerar.disabled = true;
  els.gerar.classList.add("trabalhando");
  els.barra.style.width = "0%";
  els.gerarTxt.textContent = "Gerando…";
  status("");
  if (typeof pararPrevia === "function") pararPrevia();

  try {
    gifenc ??= await import(GIFENC_URL);
    const { GIFEncoder } = gifenc;
    await document.fonts?.ready;

    const lado = ED.lado;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = lado;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const transparente = ED.fundo === "transparente";
    const D = duracaoGif();
    const fps = ED.fps;
    const total = D ? Math.max(1, Math.round(D * fps)) : 1;
    const atraso = Math.round(1000 / fps);
    if (fonte.tipo === "video") fonte.video.pause();

    const gif = GIFEncoder();
    const quadros = [];
    let primeiroPng = null;

    for (let i = 0; i < total; i++) {
      const t = i / fps;
      let origem;
      if (fonte.tipo === "estatica") origem = fonte.bitmap;
      else if (fonte.tipo === "gif") origem = quadroGifEm(tempoFonte(t));
      else { await irPara(fonte.video, tempoFonte(t)); origem = fonte.video; }
      desenharFigurinha(ctx, lado, t, D, origem, fonte.w, fonte.h);

      if (i === 0) primeiroPng = await new Promise((r) => canvas.toBlob(r, "image/png"));
      quadros.push(await createImageBitmap(canvas));

      const { data } = ctx.getImageData(0, 0, lado, lado);
      const { paleta, indices, ti } = quantizarQuadro(data, lado, transparente);
      gif.writeFrame(indices, lado, lado, transparente
        ? { palette: paleta, delay: atraso, transparent: true, transparentIndex: ti, dispose: 2 }
        : { palette: paleta, delay: atraso });

      els.barra.style.width = `${((i + 1) / total) * 100}%`;
      if (i % 2 === 0) await proximoQuadro();
    }
    gif.finish();

    const webpBlob = total === 1 ? await new Promise((r) => canvas.toBlob(r, "image/webp", 0.85)) : null;
    mostrarResultado(new Blob([gif.bytes()], { type: "image/gif" }), primeiroPng, webpBlob, quadros, fps);
    status("");
    if (typeof aposGerar === "function") {
      await aposGerar(resultado, {
        ini: trecho.ini, dur: trecho.fim - trecho.ini, vel: ED.vel, direcao: ED.direcao,
        estatica: fonte.tipo === "estatica", duracaoFinal: D ? total / fps : 0,
      });
    }
  } catch (e) {
    console.error(e);
    status("Não deu para gerar: " + (e.message || e), "erro");
  } finally {
    gerando = false;
    els.gerar.disabled = !fonte;
    els.gerar.classList.remove("trabalhando");
    els.gerarTxt.textContent = "Gerar de novo";
    reiniciarPrevia();
  }
}

function mostrarResultado(blob, png, webpBlob, quadros, fps, nome) {
  nome ??= `figurinha_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.gif`;
  resultado?.quadros?.forEach((q) => q.close?.());
  resultado = { blob, url: URL.createObjectURL(blob), nome, png, webpBlob, quadros, fps };
  if (typeof limparSaidasSom === "function") limparSaidasSom();

  els.img.src = resultado.url;
  const n = quadros?.length || 0;
  els.info.textContent = n
    ? `${ED.lado} px, ${n} ${n > 1 ? "quadros" : "quadro"}, ${kb(blob.size)}` +
      (blob.size > 2.5 * 1024 * 1024 ? ". Ficou pesada: diminua o tempo, a fluidez ou o tamanho." : "")
    : kb(blob.size);
  els.resultado.hidden = false;
  els.resultado.classList.remove("chegou"); void els.resultado.offsetWidth; els.resultado.classList.add("chegou");
  $("#titulo-resultado").textContent = "Pronta para mandar";

  const arquivo = new File([blob], nome, { type: "image/gif" });
  els.compartilhar.hidden = !navigator.canShare?.({ files: [arquivo] });
  els.baixarWebp.hidden = !webpBlob;
  els.copiar.hidden = !png;
  if (quadros) salvarRecente(resultado);
  if (matchMedia("(max-width: 900px)").matches) els.resultado.scrollIntoView({ behavior: "smooth", block: "start" });
}

function marcarDesatualizado() {
  atualizarResumo();
  if (resultado && !els.resultado.hidden) $("#titulo-resultado").textContent = "Você mudou algo: gere de novo para atualizar";
}

/* ---------- suas figurinhas (guardadas no navegador) ---------- */
const BANCO = { nome: "figurinha-maker", loja: "recentes", max: 24 };
function abrirBanco() {
  return new Promise((ok, erro) => {
    const r = indexedDB.open(BANCO.nome, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(BANCO.loja, { keyPath: "id", autoIncrement: true });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}
async function banco(modo, fn) {
  const db = await abrirBanco();
  return new Promise((ok, erro) => {
    const tx = db.transaction(BANCO.loja, modo);
    const res = fn(tx.objectStore(BANCO.loja));
    tx.oncomplete = () => ok(res?.result);
    tx.onerror = () => erro(tx.error);
  });
}

async function salvarRecente(r) {
  try {
    await banco("readwrite", (s) => s.add({ nome: r.nome, gif: r.blob, png: r.png, webp: r.webpBlob, quando: Date.now() }));
    const todas = await banco("readonly", (s) => s.getAllKeys());
    const sobra = todas.length - BANCO.max;
    if (sobra > 0) await banco("readwrite", (s) => todas.slice(0, sobra).forEach((k) => s.delete(k)));
  } catch (e) { console.warn("Sem espaço para guardar as recentes", e); }
  mostrarRecentes();
}

async function mostrarRecentes() {
  let itens = [];
  try { itens = await banco("readonly", (s) => s.getAll()); } catch { return; }
  els.recentesWrap.hidden = !itens.length;
  els.recentes.querySelectorAll("img").forEach((i) => URL.revokeObjectURL(i.src));
  els.recentes.replaceChildren(...itens.reverse().map((it) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "recente";
    b.title = "Abrir " + it.nome;
    const img = document.createElement("img");
    img.src = URL.createObjectURL(it.gif);
    img.alt = "";
    img.loading = "lazy";
    const x = Object.assign(document.createElement("span"), { className: "apagar", textContent: "×", title: "Apagar" });
    x.setAttribute("role", "button");
    x.setAttribute("aria-label", "Apagar esta figurinha");
    b.append(img, x);
    b.onclick = async (e) => {
      if (e.target === x) {
        await banco("readwrite", (s) => s.delete(it.id));
        return mostrarRecentes();
      }
      mostrarResultadoSalvo(it);
    };
    return b;
  }));
}

function mostrarResultadoSalvo(it) {
  resultado?.quadros?.forEach((q) => q.close?.());
  resultado = { blob: it.gif, url: URL.createObjectURL(it.gif), nome: it.nome, png: it.png, webpBlob: it.webp };
  if (typeof limparSaidasSom === "function") limparSaidasSom();
  els.img.src = resultado.url;
  els.info.textContent = `Feita em ${new Date(it.quando).toLocaleDateString("pt-BR")}, ${kb(it.gif.size)}`;
  els.resultado.hidden = false;
  $("#titulo-resultado").textContent = "Figurinha guardada";
  els.compartilhar.hidden = !navigator.canShare?.({ files: [new File([it.gif], it.nome, { type: "image/gif" })] });
  els.baixarWebp.hidden = !it.webp;
  els.copiar.hidden = !it.png;
  els.resultado.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

$("#limpar-recentes").addEventListener("click", async () => {
  if (!confirm("Apagar todas as figurinhas guardadas neste navegador?")) return;
  await banco("readwrite", (s) => s.clear());
  mostrarRecentes();
});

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
  } catch (e) { if (e.name !== "AbortError") status("Não deu para compartilhar: " + e.message, "erro"); }
};

els.copiar.onclick = async () => {
  if (!resultado?.png) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": resultado.png })]);
    status("Imagem copiada (só o primeiro quadro). Para a animada, baixe o GIF.", "ok");
  } catch (e) { status("O navegador não deixou copiar: " + e.message, "erro"); }
};

els.img.addEventListener("dragstart", (e) => {
  if (resultado) e.dataTransfer.setData("DownloadURL", `image/gif:${resultado.nome}:${resultado.url}`);
});

/* ---------- entrada: arquivo, link, arrastar, colar ---------- */
els.arquivo.onchange = () => els.arquivo.files[0] && carregarArquivo(els.arquivo.files[0]);
els.formLink.onsubmit = (e) => { e.preventDefault(); carregarLink(els.link.value); };
els.dropzone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); els.arquivo.click(); } });

let profArraste = 0;
document.addEventListener("dragenter", (e) => {
  if (![...e.dataTransfer.types].some((t) => t === "Files" || t === "text/uri-list")) return;
  profArraste++;
  document.body.classList.add("soltando");
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("dragleave", () => { if (--profArraste <= 0) { profArraste = 0; document.body.classList.remove("soltando"); } });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  profArraste = 0;
  document.body.classList.remove("soltando");
  const dt = e.dataTransfer;
  if (dt.files.length) {
    const f = dt.files[0];
    if (f.type.startsWith("audio/") && typeof usarArquivoDeSom === "function") return usarArquivoDeSom(f);
    return carregarArquivo(f);
  }
  const url = (dt.getData("text/uri-list") || dt.getData("text/plain")).split("\n")[0];
  if (url) { els.link.value = url; carregarLink(url); }
});

document.addEventListener("paste", (e) => {
  if (e.target === els.link) { setTimeout(() => carregarLink(els.link.value), 0); return; }
  if (e.target.matches?.("input, textarea")) return;
  const arquivo = [...(e.clipboardData?.files || [])][0];
  if (arquivo) { e.preventDefault(); return carregarArquivo(arquivo); }
  const texto = e.clipboardData?.getData("text/plain")?.trim();
  if (texto && /^https?:\/\//i.test(texto)) { e.preventDefault(); els.link.value = texto; carregarLink(texto); }
});

[["ini", els.tIni], ["fim", els.tFim]].forEach(([qual, input]) => {
  input.addEventListener("change", () => lerCampoTrecho(qual));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
});
els.gerar.onclick = gerar;

/* ---------- abas ---------- */
const abas = $$('.abas [role="tab"]');
function abrirAba(id) {
  abas.forEach((a) => {
    const sel = a.id === id;
    a.setAttribute("aria-selected", sel);
    a.tabIndex = sel ? 0 : -1;
    $("#" + a.getAttribute("aria-controls")).hidden = !sel;
  });
}
abas.forEach((a, i) => {
  a.addEventListener("click", () => abrirAba(a.id));
  a.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const prox = abas[(i + d + abas.length) % abas.length];
    abrirAba(prox.id);
    prox.focus();
  });
});
abrirAba("aba-som");

/* ---------- controles do editor ---------- */
function marcarRadio(grupo, b) {
  grupo.querySelectorAll('[role="radio"]').forEach((x) => x.setAttribute("aria-checked", x === b));
}

function escolherNoGrupo(campo, v) {
  const grupo = document.querySelector(`[data-campo="${campo}"]`);
  const b = grupo?.querySelector(`[data-v="${v}"]`);
  if (b) b.click();
}

$$("[data-campo]").forEach((grupo) => {
  grupo.addEventListener("click", (e) => {
    const b = e.target.closest('[role="radio"]');
    if (!b) return;
    marcarRadio(grupo, b);
    const campo = grupo.dataset.campo;
    const v = b.dataset.v;
    ED[campo] = isNaN(v) ? v : +v;
    if (campo === "fundo") els.corFundo.hidden = v !== "cor";
    if (["vel", "direcao", "fps"].includes(campo) && ehAnimada()) {
      const antes = trecho.fim - trecho.ini;
      atualizarTempo();
      if (trecho.fim - trecho.ini < antes - 0.05) avisarLimite();
      reiniciarPrevia();
    }
    if (campo === "movimento" || campo === "fps") reiniciarPrevia();
    if (typeof atualizarSom === "function") atualizarSom();
    marcarDesatualizado();
  });
});

$$("[data-campo-texto]").forEach((grupo) => {
  grupo.addEventListener("click", (e) => {
    const b = e.target.closest('[role="radio"]');
    if (!b) return;
    marcarRadio(grupo, b);
    ED.texto[grupo.dataset.campoTexto] = b.dataset.v;
    marcarDesatualizado();
    if (typeof atualizarSom === "function") atualizarSom();
  });
});

$("[data-efeitos]").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const v = b.dataset.v;
  const i = ED.efeitos.indexOf(v);
  if (i >= 0) ED.efeitos.splice(i, 1);
  else {
    ED.efeitos.push(v);
    if (ED.efeitos.length > 2) ED.efeitos.shift(); // no máximo 2: sai o mais antigo
  }
  $$("[data-efeitos] button").forEach((x) => x.setAttribute("aria-pressed", ED.efeitos.includes(x.dataset.v)));
  if (typeof atualizarSom === "function") atualizarSom();
  marcarDesatualizado();
});

function ligarPaleta(sel, aplicar) {
  const p = $(sel);
  p.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    p.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    aplicar(b.dataset.v);
    marcarDesatualizado();
  });
}
ligarPaleta("[data-cor-texto]", (v) => (ED.texto.cor = v));
ligarPaleta("[data-cor-borda]", (v) => (ED.corBorda = v));

const FRASES = ["KKKKKKK", "socorro", "aff", "oxe", "MDS", "é o que?", "tô bem", "bom dia", "pare", "amei", "vem", "chorando", "não", "eu?", "vai dar certo"];
$("#frases").replaceChildren(...FRASES.map((f) => {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: f });
  b.onclick = () => { els.texto.value = f; els.texto.dispatchEvent(new Event("input")); };
  return b;
}));
els.texto.addEventListener("input", () => {
  ED.texto.conteudo = els.texto.value;
  if (typeof atualizarSom === "function") atualizarSom();
  marcarDesatualizado();
});
els.textoTam.addEventListener("input", () => { ED.texto.tam = +els.textoTam.value; marcarDesatualizado(); });
els.zoom.addEventListener("input", () => { ED.zoom = +els.zoom.value; marcarDesatualizado(); });
$("#zoom-reset").addEventListener("click", () => { ED.zoom = 1; ED.panX = ED.panY = 0; els.zoom.value = 1; marcarDesatualizado(); });
$("#manter-tom").addEventListener("change", (e) => {
  ED.manterTom = e.target.checked;
  if (typeof atualizarSom === "function") atualizarSom();
  marcarDesatualizado();
});
$("#sombra").addEventListener("change", (e) => { ED.sombra = e.target.checked; marcarDesatualizado(); });
els.corFundo.oninput = () => { ED.corFundo = els.corFundo.value; marcarDesatualizado(); };
$("#resetar-visual").addEventListener("click", () => {
  [["borda", "0"], ["filtro", "normal"], ["ajuste", "contain"], ["fundo", "transparente"], ["lado", "512"]]
    .forEach(([c, v]) => escolherNoGrupo(c, v));
  $("#zoom-reset").click();
  $("#sombra").checked = ED.sombra = false;
});

/* fundo da prévia: transparente, conversa ou escuro */
$("[data-fundo-previa]").addEventListener("click", (e) => {
  const b = e.target.closest('[role="radio"]');
  if (!b) return;
  marcarRadio(e.currentTarget, b);
  els.palco.className = "palco fundo-" + b.dataset.v;
  els.chatHora.hidden = b.dataset.v !== "chat";
});

/* ---------- painel do servidor ---------- */
const painel = $("#painel-servidor");
$("#badge-servidor").addEventListener("click", () => {
  $("#cfg-servidor").value = ls.get(LS.manual) || "";
  $("#cfg-chave").value = ls.get(LS.chave) || "";
  $("#cfg-atual").textContent = SERVIDOR === null ? "desligado (config.json)"
    : (SERVIDOR || location.origin) + ` (origem: ${origemServidor})`;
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

const prontoServidor = resolverServidor().then(verificarServidor);
mostrarRecentes();
