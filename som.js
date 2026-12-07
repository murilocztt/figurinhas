/* Figurinha Maker — figurinha COM SOM.
   - Fontes de som: som do próprio vídeo, biblioteca (MyInstants + pasta "sons/" do servidor),
     arquivo/link ou gravação de voz.
   - O áudio é recortado no navegador (WAV 48 kHz mono) com o mesmo tamanho da animação.
   - O servidor monta MP4 com som (editor oficial do WhatsApp), WebP + OGG/Opus (par) e
     pode repassar ao bot não oficial. Usa globais do app.js: fonte, trecho, opcoes, els, api…  */

const SOM_LS = { favs: "fm_sons_favoritos", numero: "fm_bot_numero" };
const CLASSICOS = [
  "vine boom", "bruh", "faaah", "sad trombone", "risada", "aplausos", "tome", "uepa",
  "que isso meu filho calma", "ratinho", "cavalo", "galinha", "faustão", "silvio santos",
  "ai que delícia", "rapaz", "é mentira", "acertou mizerávi", "xaropinho", "among us",
];
const LIMITE_SOM_ANIMADA = 5; // WhatsApp: animada com som até ~5 s
const LIMITE_SOM_ESTATICA = 10; // foto com som até ~10 s

const S = (id) => document.getElementById(id);
const somEls = {
  fonteChips: document.querySelector("[data-som-fonte]"), chipVideo: S("chip-som-video"),
  painelBib: S("painel-biblioteca"), painelArq: S("painel-arquivo-som"), painelGravar: S("painel-gravar"),
  formBusca: S("form-busca-som"), busca: S("busca-som"), classicos: S("classicos"),
  abas: document.querySelector("[data-aba-som]"), statusSons: S("status-sons"), lista: S("lista-sons"),
  arquivo: S("arquivo-som"), formLink: S("form-link-som"), link: S("link-som"),
  gravar: S("btn-gravar"), tempoGravacao: S("tempo-gravacao"),
  escolhido: S("som-escolhido"), nome: S("som-nome"), dur: S("som-dur"), ouvir: S("som-ouvir"),
  campoInicio: S("campo-som-inicio"), inicio: S("som-inicio"), outInicio: S("out-som-inicio"),
  volume: S("som-volume"), outVolume: S("out-volume"), nota: S("nota-som"),
  saidas: S("saidas-som"), tocarComSom: S("tocar-com-som"), infoSom: S("info-som"),
  baixarMp4: S("baixar-mp4"), compartilharMp4: S("compartilhar-mp4"), baixarPar: S("baixar-par"),
  botWrap: S("bot-wrap"), botNumero: S("bot-numero"), botEnviar: S("bot-enviar"), botNum: S("bot-num"),
};

let somFonte = "nenhum";
let somEscolhido = null; // { nome, blob, buffer, chave }
let somSaida = null; // { wav, gif, nomeBase, mp4, webp, ogg }
let audioCtx = null;
let abaSons = "resultados";
let ultimosResultados = [];
let tocandoAgora = null; // { parar }
const cacheBlobs = new Map();

const ctxAudio = () => (audioCtx ??= new (window.AudioContext || window.webkitAudioContext)());

/* ---------- regras usadas pelo app.js ---------- */
function somAtivo() {
  if (somFonte === "nenhum") return false;
  if (somFonte === "video") return fonte?.tipo === "video";
  return !!somEscolhido?.buffer;
}

function somLimite() {
  return somAtivo() && fonte && fonte.tipo !== "estatica" ? LIMITE_SOM_ANIMADA : 10;
}

function aoMudarFonte() {
  somEls.chipVideo.hidden = fonte?.tipo !== "video";
  if (fonte) fonte.audioDecodificado = null;
  if (somFonte === "video" && fonte?.tipo !== "video") escolherFonteSom("nenhum");
  else atualizarSom();
}

function atualizarSom() {
  if (fonte && fonte.tipo !== "estatica") atualizarTempo(); // reaplica o limite de 5 s
  const partes = [];
  if (somAtivo()) {
    partes.push(fonte?.tipo === "estatica"
      ? `Imagem parada com som: a figurinha dura o tempo do som (até ${LIMITE_SOM_ESTATICA} s).`
      : `Com som, a figurinha animada tem até ${LIMITE_SOM_ANIMADA} s.`);
    if (!servidorOnline) partes.push("⚠ Servidor desligado: dá para ouvir, mas o MP4 com som só é montado com ele ligado.");
  } else if (somFonte !== "nenhum" && somFonte !== "video") {
    partes.push("Escolha um som para usar.");
  }
  somEls.nota.textContent = partes.join(" ");
}

/* ---------- escolher a fonte do som ---------- */
function escolherFonteSom(v) {
  somFonte = v;
  somEls.fonteChips.querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.v === v));
  somEls.painelBib.hidden = v !== "biblioteca";
  somEls.painelArq.hidden = v !== "arquivo";
  somEls.painelGravar.hidden = v !== "gravar";
  pararPrevia();
  if (v === "biblioteca" && !somEls.lista.children.length) mostrarAba(abaSons);
  mostrarEscolhido();
  atualizarSom();
}

function mostrarEscolhido() {
  const ehVideo = somFonte === "video";
  const temSom = ehVideo || (somFonte !== "nenhum" && somEscolhido);
  somEls.escolhido.hidden = !temSom;
  if (!temSom) return;
  somEls.campoInicio.hidden = ehVideo;
  if (ehVideo) {
    somEls.nome.textContent = "Som do vídeo";
    somEls.dur.textContent = "· mesmo trecho, velocidade e reverso";
  } else {
    somEls.nome.textContent = somEscolhido.nome;
    somEls.dur.textContent = "· " + fmt(somEscolhido.buffer.duration);
    somEls.inicio.max = Math.max(0, somEscolhido.buffer.duration - 0.2).toFixed(1);
    if (+somEls.inicio.value > +somEls.inicio.max) somEls.inicio.value = 0;
    somEls.outInicio.textContent = fmt(+somEls.inicio.value);
  }
}

async function selecionarSom(nome, blob, chave = "") {
  try {
    const buffer = await ctxAudio().decodeAudioData((await blob.arrayBuffer()).slice(0));
    somEscolhido = { nome, blob, buffer, chave };
    somEls.inicio.value = 0;
    if (somFonte === "nenhum" || somFonte === "video") escolherFonteSom("biblioteca");
    mostrarEscolhido();
    atualizarSom();
    marcarEscolhidoNaLista();
    status(`Som escolhido: ${nome}`, "ok");
  } catch (e) {
    console.error(e);
    status("Não consegui ler esse áudio. Tente outro arquivo ou link.", "erro");
  }
}

/* ---------- biblioteca ---------- */
const favoritos = () => { try { return JSON.parse(localStorage.getItem(SOM_LS.favs) || "[]"); } catch { return []; } };
const salvarFavoritos = (l) => { try { localStorage.setItem(SOM_LS.favs, JSON.stringify(l)); } catch {} };
const chaveItem = (it) => it.origem + ":" + (it.arquivo || it.url);

function statusSons(msg, tipo = "") {
  somEls.statusSons.textContent = msg;
  somEls.statusSons.className = "status " + tipo;
}

async function exigirServidor() {
  if (!servidorOnline) await verificarServidor();
  if (!servidorOnline) throw new Error("A biblioteca precisa do servidor ligado (indicador no topo).");
}

async function buscarSons(termo) {
  termo = termo.trim();
  if (!termo) return;
  somEls.busca.value = termo;
  mostrarAba("resultados", false);
  statusSons(`Buscando “${termo}”…`);
  somEls.lista.replaceChildren();
  try {
    await exigirServidor();
    const r = await fetch(api("/api/sons/buscar", { q: termo }));
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro);
    ultimosResultados = j.sons.map((s) => ({ nome: s.nome, url: s.audio || s.pagina, origem: "myinstants" }));
    renderLista(ultimosResultados);
    statusSons(ultimosResultados.length ? `${ultimosResultados.length} sons do MyInstants` : "Nada encontrado. Tente outra palavra.");
  } catch (e) {
    statusSons(e.message, "erro");
  }
}

async function mostrarAba(aba, carregar = true) {
  abaSons = aba;
  somEls.abas.querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.v === aba));
  if (!carregar) return;
  if (aba === "resultados") {
    renderLista(ultimosResultados);
    statusSons(ultimosResultados.length ? "" : "Busque um som ou toque num dos clássicos acima.");
  } else if (aba === "favoritos") {
    const f = favoritos();
    renderLista(f);
    statusSons(f.length ? "" : "Toque na ☆ de um som para guardar aqui.");
  } else {
    somEls.lista.replaceChildren();
    statusSons("Carregando sons da pasta…");
    try {
      await exigirServidor();
      const j = await (await fetch(api("/api/sons/locais"))).json();
      const itens = j.sons.map((s) => ({ nome: s.nome, arquivo: s.arquivo, origem: "pasta" }));
      renderLista(itens);
      statusSons(itens.length ? "" : "A pasta “sons” do servidor está vazia. Coloque arquivos .mp3/.ogg/.wav lá.");
    } catch (e) {
      statusSons(e.message, "erro");
    }
  }
}

function renderLista(itens) {
  const favs = new Set(favoritos().map(chaveItem));
  somEls.lista.replaceChildren(...itens.map((it) => {
    const li = document.createElement("li");
    li.dataset.chave = chaveItem(it);
    const play = Object.assign(document.createElement("button"), { type: "button", className: "icone", textContent: "▶", title: "Ouvir" });
    const nome = Object.assign(document.createElement("span"), { className: "nome", textContent: it.nome, title: it.nome });
    const fav = Object.assign(document.createElement("button"), {
      type: "button", className: "icone fav" + (favs.has(chaveItem(it)) ? " on" : ""),
      textContent: favs.has(chaveItem(it)) ? "★" : "☆", title: "Favoritar",
    });
    const usar = Object.assign(document.createElement("button"), { type: "button", className: "usar", textContent: "Usar" });
    play.onclick = () => previaItem(it, play);
    fav.onclick = () => alternarFavorito(it, fav);
    usar.onclick = async () => {
      usar.textContent = "…";
      try { await selecionarSom(it.nome, await blobDoItem(it), chaveItem(it)); }
      catch (e) { status(e.message, "erro"); }
      finally { usar.textContent = "Usar"; }
    };
    li.append(play, nome, fav, usar);
    return li;
  }));
  marcarEscolhidoNaLista();
}

function marcarEscolhidoNaLista() {
  somEls.lista.querySelectorAll("li").forEach((li) =>
    li.classList.toggle("escolhido", !!somEscolhido && li.dataset.chave === somEscolhido.chave));
}

function alternarFavorito(it, botao) {
  const l = favoritos();
  const i = l.findIndex((f) => chaveItem(f) === chaveItem(it));
  if (i >= 0) l.splice(i, 1); else l.unshift({ nome: it.nome, url: it.url, arquivo: it.arquivo, origem: it.origem });
  salvarFavoritos(l);
  botao.classList.toggle("on", i < 0);
  botao.textContent = i < 0 ? "★" : "☆";
  if (abaSons === "favoritos") mostrarAba("favoritos");
}

async function blobDoItem(it) {
  const k = chaveItem(it);
  if (cacheBlobs.has(k)) return cacheBlobs.get(k);
  await exigirServidor();
  const r = await fetch(it.origem === "pasta"
    ? api("/api/sons/local", { arquivo: it.arquivo })
    : api("/api/sons/audio", { url: it.url }));
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Não consegui baixar o som.");
  const blob = await r.blob();
  cacheBlobs.set(k, blob);
  return blob;
}

/* ---------- prévias ---------- */
function pararPrevia() {
  tocandoAgora?.parar();
  tocandoAgora = null;
}

function tocarBlob(blob, botao, inicio = 0, duracao = 0) {
  pararPrevia();
  const audio = new Audio(URL.createObjectURL(blob));
  audio.volume = Math.min(1, +somEls.volume.value);
  audio.currentTime = inicio;
  let timer = null;
  const parar = () => {
    audio.pause(); clearTimeout(timer); URL.revokeObjectURL(audio.src);
    if (botao) { botao.classList.remove("tocando"); botao.textContent = botao.dataset.rotulo || "▶"; }
  };
  if (botao) { botao.dataset.rotulo ??= botao.textContent; botao.classList.add("tocando"); botao.textContent = "■"; }
  audio.onended = () => { parar(); tocandoAgora = null; };
  if (duracao > 0) timer = setTimeout(() => { parar(); tocandoAgora = null; }, duracao * 1000);
  audio.play().catch(() => parar());
  tocandoAgora = { parar, botao };
}

async function previaItem(it, botao) {
  if (tocandoAgora?.botao === botao) return pararPrevia();
  try {
    botao.textContent = "…";
    tocarBlob(await blobDoItem(it), botao);
  } catch (e) {
    botao.textContent = "▶";
    status(e.message, "erro");
  }
}

function duracaoSomAtual() {
  if (fonte && fonte.tipo !== "estatica") return (trecho.fim - trecho.ini) / velocidade();
  return Math.min(LIMITE_SOM_ESTATICA, somEscolhido ? somEscolhido.buffer.duration - +somEls.inicio.value : 0);
}

somEls.ouvir.addEventListener("click", () => {
  if (tocandoAgora?.botao === somEls.ouvir) return pararPrevia();
  if (somFonte === "video") {
    const v = els.previa.querySelector("video");
    if (!v) return;
    v.muted = false;
    v.addEventListener("pause", () => (v.muted = true), { once: true });
    els.testarTrecho.click();
    return;
  }
  if (somEscolhido) tocarBlob(somEscolhido.blob, somEls.ouvir, +somEls.inicio.value, duracaoSomAtual());
});

/* ---------- arquivo, link e gravação ---------- */
somEls.arquivo.addEventListener("change", () => {
  const f = somEls.arquivo.files[0];
  if (f) selecionarSom(f.name.replace(/\.[^.]+$/, ""), f, "arquivo:" + f.name);
});

somEls.formLink.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = somEls.link.value.trim();
  if (!url) return;
  status("Buscando o som…");
  try {
    let blob;
    try { // link direto de áudio que permite CORS
      const r = await fetch(url);
      if (!r.ok || !/^(audio|video)\//.test(r.headers.get("Content-Type") || "")) throw 0;
      blob = await r.blob();
    } catch {
      await exigirServidor();
      const r = await fetch(api("/api/sons/audio", { url }));
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Não consegui baixar o som.");
      blob = await r.blob();
    }
    const nome = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "som").replace(/[-_]/g, " ").replace(/\.[^.]+$/, "");
    await selecionarSom(nome, blob, "link:" + url);
  } catch (err) {
    status(err.message, "erro");
  }
});

let gravador = null;
somEls.gravar.addEventListener("click", async () => {
  if (gravador?.state === "recording") return gravador.stop();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const partes = [];
    gravador = new MediaRecorder(stream);
    const comeco = Date.now();
    const relogio = setInterval(() => {
      const s = (Date.now() - comeco) / 1000;
      somEls.tempoGravacao.textContent = `Gravando… ${fmt(s)} (toque de novo para parar)`;
      if (s >= LIMITE_SOM_ESTATICA) gravador.stop();
    }, 100);
    gravador.ondataavailable = (e) => e.data.size && partes.push(e.data);
    gravador.onstop = async () => {
      clearInterval(relogio);
      stream.getTracks().forEach((t) => t.stop());
      somEls.gravar.classList.remove("gravando");
      somEls.gravar.textContent = "● Gravar de novo";
      somEls.tempoGravacao.textContent = "Até 10 s. Fale perto do microfone.";
      await selecionarSom("Minha voz", new Blob(partes, { type: gravador.mimeType }), "voz:" + comeco);
      escolherFonteSom("gravar");
    };
    gravador.start();
    somEls.gravar.classList.add("gravando");
    somEls.gravar.textContent = "■ Parar";
  } catch (e) {
    status("Não consegui usar o microfone: " + (e.message || e), "erro");
  }
});

/* ---------- recorte do áudio (WAV) ---------- */
async function audioDoVideo() {
  if (fonte.audioDecodificado) return fonte.audioDecodificado;
  try {
    fonte.audioDecodificado = await ctxAudio().decodeAudioData(await fonte.arquivo.arrayBuffer());
  } catch {
    throw new Error("Esse vídeo não tem som (ou o navegador não conseguiu ler o áudio dele).");
  }
  return fonte.audioDecodificado;
}

function recorteInvertido(buf, inicio, dur) {
  const sr = buf.sampleRate;
  const a = Math.floor(inicio * sr);
  const n = Math.max(1, Math.min(Math.floor(dur * sr), buf.length - a));
  const out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c).subarray(a, a + n);
    const dst = out.getChannelData(c);
    for (let i = 0; i < n; i++) dst[i] = src[n - 1 - i];
  }
  return out;
}

function codificarWav(buf) {
  const dados = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const view = new DataView(new ArrayBuffer(44 + dados.length * 2));
  const txt = (o, s) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  txt(0, "RIFF"); view.setUint32(4, 36 + dados.length * 2, true); txt(8, "WAVE");
  txt(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  txt(36, "data"); view.setUint32(40, dados.length * 2, true);
  for (let i = 0; i < dados.length; i++) {
    const s = Math.max(-1, Math.min(1, dados[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

async function renderizarSom({ ini, dur, vel, reverso, estatica, duracaoFinal }) {
  const volume = +somEls.volume.value;
  let buffer, inicio, trechoDur, taxa = 1, inverter = false;
  if (somFonte === "video") {
    buffer = await audioDoVideo();
    inicio = ini; trechoDur = dur; taxa = vel; inverter = reverso;
  } else {
    buffer = somEscolhido.buffer;
    inicio = +somEls.inicio.value;
    trechoDur = estatica ? LIMITE_SOM_ESTATICA : duracaoFinal;
  }
  trechoDur = Math.max(0.1, Math.min(trechoDur, buffer.duration - inicio));
  // o som acompanha a animação; numa imagem parada, a figurinha dura o tempo do som
  const saida = estatica ? trechoDur : duracaoFinal;
  const SR = 48000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(saida * SR)), SR);
  const src = off.createBufferSource();
  src.buffer = inverter ? recorteInvertido(buffer, inicio, trechoDur) : buffer;
  src.playbackRate.value = taxa;
  const ganho = off.createGain();
  ganho.gain.setValueAtTime(volume, 0);
  ganho.gain.setValueAtTime(volume, Math.max(0, saida - 0.04));
  ganho.gain.linearRampToValueAtTime(0, saida); // evita estalo no fim
  src.connect(ganho).connect(off.destination);
  src.start(0, inverter ? 0 : inicio, trechoDur);
  return { wav: codificarWav(await off.startRendering()), duracao: saida };
}

/* ---------- depois de gerar o GIF ---------- */
const paraBase64 = (blob) => new Promise((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1]);
  r.onerror = erro;
  r.readAsDataURL(blob);
});
const deBase64 = (b64, tipo) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: tipo });

function limparSaidasSom() {
  somSaida = null;
  somEls.saidas.hidden = true;
  [somEls.baixarMp4, somEls.baixarPar].forEach((b) => (b.disabled = true));
  somEls.compartilharMp4.hidden = true;
  somEls.botWrap.hidden = true;
  els.baixar.classList.replace("secundario", "primario");
}

async function aposGerar(res, info) {
  if (!somAtivo()) return;
  try {
    status("Preparando o som…");
    const { wav, duracao } = await renderizarSom(info);
    somSaida = { wav, gif: res.blob, nomeBase: res.nome.replace(/\.gif$/, "") };
    somEls.saidas.hidden = false;
    somEls.infoSom.textContent = `som de ${fmt(duracao)}`;
    if (!servidorOnline) await verificarServidor();
    if (!servidorOnline) {
      status("Figurinha gerada. Para montar o MP4 com som, o servidor precisa estar ligado.", "aviso");
      return;
    }
    status("Montando a figurinha com som…");
    const r = await fetch(api("/api/som/montar"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        gif: await paraBase64(res.blob), wav: await paraBase64(wav),
        fundo: opcoes.fundo === "cor" ? els.corFundo.value : "#ffffff",
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro || "HTTP " + r.status);
    Object.assign(somSaida, {
      mp4: deBase64(j.mp4, "video/mp4"), webp: deBase64(j.webp, "image/webp"), ogg: deBase64(j.ogg, "audio/ogg"),
    });
    somEls.baixarMp4.disabled = somEls.baixarPar.disabled = false;
    els.baixar.classList.replace("primario", "secundario");
    const mp4File = new File([somSaida.mp4], somSaida.nomeBase + ".mp4", { type: "video/mp4" });
    somEls.compartilharMp4.hidden = !navigator.canShare?.({ files: [mp4File] });
    const bot = statusServidor?.bot;
    somEls.botWrap.hidden = !bot?.conectado;
    if (bot?.numero) somEls.botNum.textContent = "+" + bot.numero;
    els.info.textContent += ` · MP4 ${kb(somSaida.mp4.size)}`;
    status("Figurinha com som pronta! Baixe o MP4 ou envie pelo bot.", "ok");
  } catch (e) {
    console.error(e);
    status("A figurinha foi gerada, mas o som falhou: " + e.message, "erro");
  }
}

somEls.tocarComSom.addEventListener("click", () => {
  if (!somSaida) return;
  if (tocandoAgora?.botao === somEls.tocarComSom) return pararPrevia();
  const url = els.img.src;
  els.img.src = ""; els.img.src = url; // reinicia a animação junto com o som
  tocarBlob(somSaida.wav, somEls.tocarComSom);
});

somEls.baixarMp4.addEventListener("click", () => somSaida?.mp4 && baixar(somSaida.mp4, somSaida.nomeBase + ".mp4"));
somEls.baixarPar.addEventListener("click", () => {
  if (!somSaida?.webp) return;
  baixar(somSaida.webp, somSaida.nomeBase + ".webp");
  setTimeout(() => baixar(somSaida.ogg, somSaida.nomeBase + ".ogg"), 500);
});
somEls.compartilharMp4.addEventListener("click", async () => {
  try {
    await navigator.share({ files: [new File([somSaida.mp4], somSaida.nomeBase + ".mp4", { type: "video/mp4" })] });
  } catch (e) { if (e.name !== "AbortError") status("Não foi possível compartilhar: " + e.message, "erro"); }
});

/* ---------- bot ---------- */
function normalizarNumero(txt) {
  let n = String(txt).replace(/\D/g, "");
  if (n.length === 10 || n.length === 11) n = "55" + n; // só DDD + número: assume Brasil
  return n;
}

somEls.botEnviar.addEventListener("click", async () => {
  if (!somSaida) return;
  const para = normalizarNumero(somEls.botNumero.value);
  if (para.length < 12) return status("Digite seu número com DDD, ex.: 67 99999-9999.", "erro");
  try { localStorage.setItem(SOM_LS.numero, somEls.botNumero.value); } catch {}
  somEls.botEnviar.disabled = true;
  status("Enviando pelo bot…");
  try {
    const r = await fetch(api("/api/bot/enviar"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gif: await paraBase64(somSaida.gif), wav: await paraBase64(somSaida.wav), para }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro || "HTTP " + r.status);
    status("Enviada! Confira a conversa com o bot no WhatsApp.", "ok");
  } catch (e) {
    status("O bot não conseguiu enviar: " + e.message, "erro");
  } finally {
    somEls.botEnviar.disabled = false;
  }
});

/* ---------- eventos e início ---------- */
somEls.fonteChips.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) escolherFonteSom(b.dataset.v);
});
somEls.abas.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) mostrarAba(b.dataset.v);
});
somEls.formBusca.addEventListener("submit", (e) => { e.preventDefault(); buscarSons(somEls.busca.value); });
somEls.classicos.replaceChildren(...CLASSICOS.map((t) => {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: t });
  b.onclick = () => buscarSons(t);
  return b;
}));
somEls.inicio.addEventListener("input", () => (somEls.outInicio.textContent = fmt(+somEls.inicio.value)));
somEls.volume.addEventListener("input", () => (somEls.outVolume.textContent = Math.round(+somEls.volume.value * 100) + "%"));
try { somEls.botNumero.value = localStorage.getItem(SOM_LS.numero) || ""; } catch {}

// acompanha o estado do servidor (o app.js verifica ao abrir e quando precisa)
const _verificarServidor = verificarServidor;
verificarServidor = async (...a) => { await _verificarServidor(...a); atualizarSom(); };
setTimeout(atualizarSom, 1500);
