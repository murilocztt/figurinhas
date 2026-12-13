/* Figurinha Maker - figurinha COM SOM.
   - Bibliotecas: MyInstants (em alta, categorias, busca), efeitos de bolso (gerados aqui, funcionam
     sem servidor), favoritos e a pasta "sons/" do servidor. Também: som do vídeo, arquivo, link, voz.
   - O trecho do som é escolhido numa forma de onda e recortado no navegador (WAV 48 kHz mono).
   - O servidor monta MP4 + WebP + OGG; sem servidor, o navegador grava o vídeo com som sozinho.
   Usa globais do app.js e do render.js: fonte, trecho, ED, els, api, status, duracaoGif…  */

const SOM_LS = { favs: "fm_sons_favoritos", numero: "fm_bot_numero" };
const LIMITE_SOM_ANIMADA = 5; // WhatsApp: animada com som até ~5 s
const LIMITE_SOM_ESTATICA = 10; // foto com som até ~10 s

const ESTANTES = [
  { id: "em-alta", nome: "Em alta" },
  { id: "bolso", nome: "Efeitos de bolso", semServidor: true },
  { id: "memes", nome: "Memes" },
  { id: "reactions", nome: "Reações" },
  { id: "whatsapp audios", nome: "Áudios de zap" },
  { id: "sound effects", nome: "Efeitos sonoros" },
  { id: "tiktok trends", nome: "TikTok" },
  { id: "viral", nome: "Virais" },
  { id: "games", nome: "Games" },
  { id: "television", nome: "TV" },
  { id: "movies", nome: "Filmes" },
  { id: "music", nome: "Música" },
  { id: "sports", nome: "Futebol e esportes" },
  { id: "anime & manga", nome: "Anime" },
  { id: "pranks", nome: "Pegadinhas" },
  { id: "mundo", nome: "Em alta no mundo" },
  { id: "recentes", nome: "Novos" },
  { id: "favoritos", nome: "★ Favoritos", semServidor: true },
  { id: "pasta", nome: "Da sua pasta" },
];

const S = (id) => document.getElementById(id);
const somEls = {
  estantes: document.querySelector("[data-estantes]"), formBusca: S("form-busca-som"), busca: S("busca-som"),
  statusSons: S("status-sons"), lista: S("lista-sons"), mais: S("mais-sons"),
  somVideo: S("som-do-video"), arquivo: S("arquivo-som"), formLink: S("form-link-som"), link: S("link-som"),
  gravar: S("btn-gravar"), gravarTxt: S("gravar-txt"), tempoGravacao: S("tempo-gravacao"),
  escolhido: S("som-escolhido"), nome: S("som-nome"), dur: S("som-dur"), ouvir: S("som-ouvir"), remover: S("som-remover"),
  ondaWrap: S("onda-wrap"), onda: S("onda"), janela: S("onda-janela"), cursor: S("onda-cursor"), ondaNota: S("onda-nota"),
  volume: S("som-volume"), outVolume: S("out-volume"), nota: S("nota-som"), tocarPrevia: S("tocar-previa"),
  saidas: S("saidas-som"), infoSom: S("info-som"),
  baixarMp4: S("baixar-mp4"), compartilharMp4: S("compartilhar-mp4"), baixarPar: S("baixar-par"),
  botWrap: S("bot-wrap"), botNumero: S("bot-numero"), botEnviar: S("bot-enviar"), botNum: S("bot-num"),
};

let somFonte = "nenhum"; // "nenhum" | "escolhido" | "video"
let somEscolhido = null; // { nome, blob, buffer, chave, ini, fim }
let somSaida = null;
let audioCtx = null;
let estante = { id: "", pagina: 1, termo: "" };
const SONS_POR_VEZ = 16; // cards mostrados de cada vez; o resto fica na reserva até "Mostrar mais"
let reservaPads = [];
let temMaisPagina = false;
let tocandoAgora = null; // { parar, botao }
const cacheBlobs = new Map();

const ctxAudio = () => (audioCtx ??= new (window.AudioContext || window.webkitAudioContext)());
const limitar = (v, a, b) => Math.min(Math.max(v, a), b);

/* ---------- regras usadas pelo app.js ---------- */
function somAtivo() {
  if (somFonte === "video") return fonte?.tipo === "video";
  return somFonte === "escolhido" && !!somEscolhido?.buffer;
}
function somLimite() {
  return somAtivo() && fonte && fonte.tipo !== "estatica" ? LIMITE_SOM_ANIMADA : 10;
}
function duracaoSomEstatica() {
  return somFonte === "escolhido" && somEscolhido ? somEscolhido.fim - somEscolhido.ini : 0;
}

function aoMudarFonte() {
  somEls.somVideo.hidden = fonte?.tipo !== "video";
  if (fonte) fonte.audioDecodificado = null;
  if (somFonte === "video" && fonte?.tipo !== "video") somFonte = "nenhum";
  atualizarSom();
}

// janela do som: numa animação ela tem o tamanho da figurinha; numa foto, você escolhe (até 10 s)
function normalizarJanela() {
  if (!somEscolhido) return;
  const b = somEscolhido.buffer.duration;
  let { ini, fim } = somEscolhido;
  if (ehAnimada()) {
    const L = Math.min(duracaoGif() || b, b);
    ini = limitar(ini, 0, b - L);
    fim = ini + L;
  } else {
    ini = limitar(ini, 0, Math.max(0, b - 0.3));
    fim = limitar(fim, ini + 0.3, Math.min(b, ini + LIMITE_SOM_ESTATICA));
  }
  Object.assign(somEscolhido, { ini, fim });
}

function atualizarSom() {
  if (ehAnimada()) atualizarTempo(); // reaplica o limite de 5 s
  normalizarJanela();
  mostrarEscolhido();
  atualizarResumo();
  const partes = [];
  if (somAtivo()) {
    partes.push(fonte?.tipo === "estatica"
      ? "Numa imagem parada, a figurinha dura o tempo do som (até 10 s)."
      : `Com som, a figurinha animada vai até ${LIMITE_SOM_ANIMADA} s.`);
    if (!servidorOnline) partes.push("Com o servidor desligado, o vídeo com som é gravado aqui mesmo no navegador.");
  }
  somEls.nota.textContent = partes.join(" ");
  marcarDesatualizado();
}

/* ---------- som escolhido ---------- */
function mostrarEscolhido() {
  const ehVideo = somFonte === "video";
  const tem = ehVideo || (somFonte === "escolhido" && somEscolhido);
  somEls.escolhido.hidden = !tem;
  somEls.somVideo.classList.toggle("ativo", ehVideo);
  if (!tem) return;
  somEls.ondaWrap.hidden = ehVideo;
  if (ehVideo) {
    somEls.nome.textContent = "Som do vídeo";
    somEls.dur.textContent = "o mesmo trecho, na mesma velocidade e direção";
    somEls.ondaNota.textContent = "";
    return;
  }
  const { buffer, ini, fim } = somEscolhido;
  somEls.nome.textContent = somEscolhido.nome;
  somEls.dur.textContent = `usando ${fmt(fim - ini)} de ${fmt(buffer.duration)}`;
  const d = buffer.duration;
  somEls.janela.style.left = (ini / d) * 100 + "%";
  somEls.janela.style.width = ((fim - ini) / d) * 100 + "%";
  somEls.janela.classList.toggle("fixa", ehAnimada());
  somEls.ondaNota.textContent = ehAnimada()
    ? "Arraste a janela para escolher que parte do som toca. O tamanho acompanha a animação."
    : "Arraste a janela ou as pontas para escolher a parte do som.";
  desenharOnda();
}

function desenharOnda() {
  if (!somEscolhido) return;
  const cv = somEls.onda;
  const w = cv.clientWidth || 600;
  const dpr = devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
  cv.height = 88 * dpr;
  const c = cv.getContext("2d");
  const dados = somEscolhido.picos ??= picos(somEscolhido.buffer, 400);
  c.clearRect(0, 0, cv.width, cv.height);
  const barras = Math.floor(w / 4);
  const meio = cv.height / 2;
  const cor = getComputedStyle(document.documentElement).getPropertyValue("--tinta").trim() || "#16123a";
  c.fillStyle = cor;
  for (let i = 0; i < barras; i++) {
    const v = dados[Math.floor((i / barras) * dados.length)];
    const h = Math.max(2 * dpr, v * cv.height * 0.9);
    c.beginPath();
    c.roundRect(i * 4 * dpr, meio - h / 2, 2.5 * dpr, h, 2 * dpr);
    c.fill();
  }
}

function picos(buf, n) {
  const d = buf.getChannelData(0);
  const passo = Math.max(1, Math.floor(d.length / n));
  const out = new Float32Array(n);
  let max = 0.0001;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = i * passo, f = Math.min(d.length, j + passo); j < f; j += 4) m = Math.max(m, Math.abs(d[j]));
    out[i] = m; max = Math.max(max, m);
  }
  return out.map((v) => v / max);
}
addEventListener("resize", () => somEscolhido && !somEls.escolhido.hidden && desenharOnda());

arrastavel(somEls.janela, somEls.ondaWrap,
  () => ({ ini: somEscolhido.ini, fim: somEscolhido.fim, total: somEscolhido.buffer.duration }),
  (j, qual) => {
    if (!j) return atualizarResumo();
    if (ehAnimada() && qual !== "meio") return; // tamanho fixo
    Object.assign(somEscolhido, j);
    normalizarJanela();
    mostrarEscolhido();
    atualizarResumo();
    marcarDesatualizado();
  });

async function selecionarSom(nome, blob, chave = "") {
  try {
    const buffer = await ctxAudio().decodeAudioData((await blob.arrayBuffer()).slice(0));
    somEscolhido = { nome, blob, buffer, chave, ini: 0, fim: Math.min(buffer.duration, ehAnimada() ? 5 : LIMITE_SOM_ESTATICA) };
    somFonte = "escolhido";
    atualizarSom();
    marcarEscolhidoNaLista();
    status(`Som escolhido: ${nome}`, "ok");
    somEls.escolhido.classList.remove("chegou"); void somEls.escolhido.offsetWidth; somEls.escolhido.classList.add("chegou");
  } catch (e) {
    console.error(e);
    status("Não consegui ler esse áudio. Tente outro arquivo ou link.", "erro");
  }
}
function usarArquivoDeSom(f) {
  selecionarSom(f.name.replace(/\.[^.]+$/, ""), f, "arquivo:" + f.name);
}

somEls.remover.addEventListener("click", () => {
  pararPrevia();
  somFonte = "nenhum";
  somEscolhido = null;
  marcarEscolhidoNaLista();
  atualizarSom();
});
somEls.somVideo.addEventListener("click", () => {
  somFonte = somFonte === "video" ? "nenhum" : "video";
  atualizarSom();
});

/* ---------- bibliotecas ---------- */
const favoritos = () => { try { return JSON.parse(localStorage.getItem(SOM_LS.favs) || "[]"); } catch { return []; } };
const salvarFavoritos = (l) => { try { localStorage.setItem(SOM_LS.favs, JSON.stringify(l)); } catch {} };
const chaveItem = (it) => it.origem + ":" + (it.arquivo || it.url || it.id);

function statusSons(msg, tipo = "") {
  somEls.statusSons.textContent = msg;
  somEls.statusSons.className = "status pequeno " + tipo;
}

async function exigirServidor() {
  if (!servidorOnline) await verificarServidor();
  if (!servidorOnline) throw new Error("Essa biblioteca precisa do servidor ligado. Os efeitos de bolso funcionam sempre.");
}

function desenharEstantes() {
  const temPasta = (statusServidor?.sons_locais || 0) > 0;
  const lista = ESTANTES.filter((e) => e.id !== "pasta" || temPasta);
  if (estante.termo) lista.unshift({ id: "busca", nome: `“${estante.termo}”` });
  somEls.estantes.replaceChildren(...lista.map((e) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: e.nome });
    b.setAttribute("role", "tab");
    b.dataset.v = e.id;
    b.setAttribute("aria-selected", e.id === estante.id);
    if (!servidorOnline && !e.semServidor && e.id !== "busca") b.classList.add("precisa-servidor");
    b.onclick = () => abrirEstante(e.id);
    return b;
  }));
}

async function abrirEstante(id, pagina = 1) {
  pararPrevia();
  const nova = pagina === 1;
  estante = { ...estante, id, pagina };
  if (id !== "busca") estante.termo = nova ? "" : estante.termo;
  if (nova) { desenharEstantes(); somEls.lista.replaceChildren(); }
  somEls.mais.hidden = true;
  reservaPads = [];
  temMaisPagina = false;

  if (id === "bolso") {
    mostrarPads(SONS_BOLSO.map((s) => ({ nome: s.nome, id: s.id, origem: "bolso" })));
    return statusSons("Feitos aqui mesmo, funcionam sem internet.");
  }
  if (id === "favoritos") {
    const f = favoritos();
    mostrarPads(f);
    return statusSons(f.length ? "" : "Toque na estrela de um som para guardar aqui.");
  }
  statusSons(nova ? "Carregando…" : "Carregando mais…");
  try {
    await exigirServidor();
    let itens;
    if (id === "pasta") {
      const j = await (await fetch(api("/api/sons/locais"))).json();
      itens = j.sons.map((s) => ({ nome: s.nome, arquivo: s.arquivo, origem: "pasta" }));
    } else {
      const r = id === "busca"
        ? await fetch(api("/api/sons/buscar", { q: estante.termo, p: pagina }))
        : await fetch(api("/api/sons/lista", { c: id, p: pagina }));
      const j = await r.json();
      if (!r.ok) throw new Error(j.erro);
      itens = j.sons.map((s) => ({ nome: s.nome, url: s.audio || s.pagina, origem: "myinstants" }));
    }
    if (estante.id !== id) return; // trocou de estante enquanto carregava
    temMaisPagina = id !== "pasta" && itens.length >= 20;
    mostrarPads(itens, !nova);
    statusSons(itens.length || !nova ? "" : id === "busca" ? "Nada com esse nome. Tente outra palavra." : "Nada por aqui agora.");
  } catch (e) {
    statusSons(e.message, "erro");
  }
}

// mostra um lote de cards; o que sobrar aparece no próximo "Mostrar mais" sem buscar de novo
function mostrarPads(itens, acrescentar = false) {
  reservaPads = itens.slice(SONS_POR_VEZ);
  renderPads(itens.slice(0, SONS_POR_VEZ), acrescentar);
  somEls.mais.hidden = !reservaPads.length && !temMaisPagina;
}

function mostrarMaisSons() {
  if (reservaPads.length) mostrarPads(reservaPads, true);
  else abrirEstante(estante.id, estante.pagina + 1);
}

function buscarSons(termo) {
  termo = termo.trim();
  if (!termo) return;
  estante.termo = termo;
  abrirEstante("busca");
}

const CORES_PAD = 6;
function corDoNome(nome) {
  let h = 0;
  for (const ch of nome) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h) % CORES_PAD;
}

function renderPads(itens, acrescentar = false) {
  const favs = new Set(favoritos().map(chaveItem));
  const novos = itens.map((it) => {
    const li = document.createElement("li");
    li.className = "pad";
    li.dataset.cor = corDoNome(it.nome);
    li.dataset.chave = chaveItem(it);
    const tocar = Object.assign(document.createElement("button"), { type: "button", className: "pad-tocar" });
    tocar.setAttribute("aria-label", "Ouvir " + it.nome);
    tocar.innerHTML = '<span class="pad-icone" aria-hidden="true"></span>';
    tocar.append(Object.assign(document.createElement("span"), { className: "pad-nome", textContent: it.nome }));
    const fav = Object.assign(document.createElement("button"), {
      type: "button", className: "pad-fav", textContent: favs.has(chaveItem(it)) ? "★" : "☆",
    });
    fav.setAttribute("aria-label", "Favoritar " + it.nome);
    fav.setAttribute("aria-pressed", favs.has(chaveItem(it)));
    const usar = Object.assign(document.createElement("button"), { type: "button", className: "pad-usar", textContent: "Usar" });
    usar.setAttribute("aria-label", "Usar " + it.nome);
    tocar.onclick = () => previaItem(it, li);
    fav.onclick = () => alternarFavorito(it, fav);
    usar.onclick = async () => {
      usar.textContent = "…";
      try { await selecionarSom(it.nome, await blobDoItem(it), chaveItem(it)); }
      catch (e) { status(e.message, "erro"); }
      finally { usar.textContent = "Usar"; }
    };
    li.append(tocar, fav, usar);
    return li;
  });
  if (acrescentar) somEls.lista.append(...novos);
  else somEls.lista.replaceChildren(...novos);
  marcarEscolhidoNaLista();
}

function marcarEscolhidoNaLista() {
  somEls.lista.querySelectorAll(".pad").forEach((li) =>
    li.classList.toggle("escolhido", somFonte === "escolhido" && !!somEscolhido && li.dataset.chave === somEscolhido.chave));
}

function alternarFavorito(it, botao) {
  const l = favoritos();
  const i = l.findIndex((f) => chaveItem(f) === chaveItem(it));
  if (i >= 0) l.splice(i, 1);
  else l.unshift({ nome: it.nome, url: it.url, arquivo: it.arquivo, id: it.id, origem: it.origem });
  salvarFavoritos(l);
  botao.textContent = i < 0 ? "★" : "☆";
  botao.setAttribute("aria-pressed", i < 0);
  if (estante.id === "favoritos") abrirEstante("favoritos");
}

async function blobDoItem(it) {
  const k = chaveItem(it);
  if (cacheBlobs.has(k)) return cacheBlobs.get(k);
  let blob;
  if (it.origem === "bolso") blob = await gerarSomBolso(it.id);
  else {
    await exigirServidor();
    const r = await fetch(it.origem === "pasta"
      ? api("/api/sons/local", { arquivo: it.arquivo })
      : api("/api/sons/audio", { url: it.url }));
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Não consegui baixar esse som.");
    blob = await r.blob();
  }
  cacheBlobs.set(k, blob);
  return blob;
}

/* ---------- tocar ---------- */
function pararPrevia() {
  tocandoAgora?.parar();
  tocandoAgora = null;
}

async function previaItem(it, li) {
  if (tocandoAgora?.botao === li) return pararPrevia();
  pararPrevia();
  li.classList.add("carregando");
  try {
    const audio = new Audio(URL.createObjectURL(await blobDoItem(it)));
    const parar = () => { audio.pause(); URL.revokeObjectURL(audio.src); li.classList.remove("tocando", "carregando"); };
    audio.onended = () => { parar(); tocandoAgora = null; };
    tocandoAgora = { parar, botao: li };
    li.classList.replace("carregando", "tocando");
    await audio.play();
  } catch (e) {
    li.classList.remove("carregando", "tocando");
    status(e.message, "erro");
  }
}

// toca um AudioBuffer com volume (até 200%); retorna quando começou
function tocarBuffer(buf, botao, { inicio = 0, duracao, aoTerminar, cursor } = {}) {
  pararPrevia();
  const ac = ctxAudio();
  ac.resume();
  const src = ac.createBufferSource();
  src.buffer = buf;
  const g = ac.createGain();
  g.gain.value = +somEls.volume.value;
  src.connect(g).connect(ac.destination);
  const comeco = ac.currentTime;
  src.start(0, inicio, duracao);
  botao?.classList.add("tocando");
  let raf = 0;
  if (cursor) {
    somEls.cursor.hidden = false;
    const passo = () => {
      const pos = inicio + (ac.currentTime - comeco);
      somEls.cursor.style.left = (pos / buf.duration) * 100 + "%";
      raf = requestAnimationFrame(passo);
    };
    passo();
  }
  const parar = () => {
    try { src.stop(); } catch {}
    cancelAnimationFrame(raf);
    somEls.cursor.hidden = true;
    botao?.classList.remove("tocando");
  };
  src.onended = () => { if (tocandoAgora?.parar === parar) { parar(); tocandoAgora = null; aoTerminar?.(); } };
  tocandoAgora = { parar, botao };
}

somEls.ouvir.addEventListener("click", async () => {
  if (tocandoAgora?.botao === somEls.ouvir) return pararPrevia();
  if (somFonte === "video") return tocarPreviaComSom();
  if (!somEscolhido) return;
  const { buffer, ini, fim } = somEscolhido;
  tocarBuffer(buffer, somEls.ouvir, { inicio: ini, duracao: fim - ini, cursor: true });
});

// prévia da figurinha com o som, do começo e sincronizada
async function tocarPreviaComSom() {
  const botao = somEls.tocarPrevia;
  if (tocandoAgora?.botao === botao) return pararPrevia();
  if (!fonte) return;
  if (!somAtivo()) {
    reiniciarPrevia();
    status("A prévia recomeçou. Para ouvir junto, escolha um som na aba Som.", "aviso");
    return;
  }
  try {
    botao.classList.add("carregando");
    const { buffer } = await renderizarSom(infoAtual());
    reiniciarPrevia();
    tocarBuffer(buffer, botao, { aoTerminar: () => {} });
  } catch (e) {
    status(e.message, "erro");
  } finally {
    botao.classList.remove("carregando");
  }
}
somEls.tocarPrevia.addEventListener("click", tocarPreviaComSom);

function infoAtual() {
  const D = duracaoGif();
  return { ini: trecho.ini, dur: trecho.fim - trecho.ini, vel: ED.vel, direcao: ED.direcao,
           estatica: !ehAnimada(), duracaoFinal: D ? Math.round(D * ED.fps) / ED.fps : 0 };
}

/* ---------- arquivo, link e gravação ---------- */
somEls.arquivo.addEventListener("change", () => {
  const f = somEls.arquivo.files[0];
  if (f) usarArquivoDeSom(f);
});

somEls.formLink.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = somEls.link.value.trim();
  if (!url) return;
  status("Buscando o som…");
  try {
    let blob;
    try {
      const r = await fetch(url);
      if (!r.ok || !/^(audio|video)\//.test(r.headers.get("Content-Type") || "")) throw 0;
      blob = await r.blob();
    } catch {
      await exigirServidor();
      const r = await fetch(api("/api/sons/audio", { url }));
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Não consegui baixar esse som.");
      blob = await r.blob();
    }
    const nome = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "som")
      .replace(/[-_]/g, " ").replace(/\.[^.]+$/, "");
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
      somEls.tempoGravacao.textContent = `${fmt(s)} de 10 s, toque para parar`;
      if (s >= LIMITE_SOM_ESTATICA) gravador.stop();
    }, 100);
    gravador.ondataavailable = (e) => e.data.size && partes.push(e.data);
    gravador.onstop = async () => {
      clearInterval(relogio);
      stream.getTracks().forEach((t) => t.stop());
      somEls.gravar.classList.remove("gravando");
      somEls.gravarTxt.textContent = "Gravar de novo";
      somEls.tempoGravacao.textContent = "até 10 s pelo microfone";
      await selecionarSom("Minha voz", new Blob(partes, { type: gravador.mimeType }), "voz:" + comeco);
    };
    gravador.start();
    somEls.gravar.classList.add("gravando");
    somEls.gravarTxt.textContent = "Gravando…";
  } catch (e) {
    status("Não consegui usar o microfone: " + (e.message || e), "erro");
  }
});

/* ---------- efeitos de bolso (sintetizados, sem servidor) ---------- */
function ruido(ac, dur) {
  const b = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ac.createBufferSource();
  s.buffer = b;
  return s;
}
function env(ac, alvo, t0, ataque, pico, queda) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(pico, t0 + ataque);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + ataque + queda);
  g.connect(alvo);
  return g;
}
function osc(ac, tipo, f0, f1, t0, dur, saida) {
  const o = ac.createOscillator();
  o.type = tipo;
  o.frequency.setValueAtTime(f0, t0);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  o.connect(saida);
  o.start(t0); o.stop(t0 + dur + 0.05);
  return o;
}
function bumbo(ac, out, t) {
  osc(ac, "sine", 160, 45, t, 0.25, env(ac, out, t, 0.005, 0.9, 0.25));
}

const SONS_BOLSO = [
  { id: "boom", nome: "Boom grave", dur: 1.6, fazer(ac, out) {
      osc(ac, "sine", 120, 38, 0, 1.2, env(ac, out, 0, 0.01, 1, 1.4));
      osc(ac, "triangle", 240, 60, 0, 0.4, env(ac, out, 0, 0.005, 0.35, 0.4));
      const n = ruido(ac, 0.3); const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 600;
      n.connect(f).connect(env(ac, out, 0, 0.003, 0.5, 0.25)); n.start(0);
  } },
  { id: "boing", nome: "Boing", dur: 0.9, fazer(ac, out) {
      const o = osc(ac, "sine", 180, 520, 0, 0.8, env(ac, out, 0, 0.01, 0.8, 0.8));
      const lfo = ac.createOscillator(); lfo.frequency.value = 14;
      const p = ac.createGain(); p.gain.value = 60; lfo.connect(p).connect(o.frequency); lfo.start(0); lfo.stop(0.9);
  } },
  { id: "plim", nome: "Plim", dur: 1.4, fazer(ac, out) {
      osc(ac, "sine", 1318, 0, 0, 1.3, env(ac, out, 0, 0.005, 0.6, 1.2));
      osc(ac, "sine", 2637, 0, 0, 0.8, env(ac, out, 0, 0.005, 0.2, 0.7));
  } },
  { id: "pop", nome: "Pop", dur: 0.25, fazer(ac, out) {
      osc(ac, "sine", 900, 140, 0, 0.08, env(ac, out, 0, 0.002, 0.9, 0.12));
  } },
  { id: "buzina", nome: "Buzina de estádio", dur: 1.3, fazer(ac, out) {
      const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 2400; f.connect(out);
      const g = ac.createGain(); g.connect(f);
      g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(0.35, 0.05);
      g.gain.setValueAtTime(0.35, 1.05); g.gain.linearRampToValueAtTime(0, 1.25);
      [440, 443, 554, 659].forEach((fr) => osc(ac, "sawtooth", fr, 0, 0, 1.25, g));
  } },
  { id: "erro", nome: "Resposta errada", dur: 1, fazer(ac, out) {
      [0, 0.35].forEach((t) => osc(ac, "square", 140, 120, t, 0.3, env(ac, out, t, 0.01, 0.35, 0.3)));
  } },
  { id: "moeda", nome: "Moedinha", dur: 0.7, fazer(ac, out) {
      osc(ac, "square", 988, 0, 0, 0.08, env(ac, out, 0, 0.002, 0.25, 0.08));
      osc(ac, "square", 1319, 0, 0.08, 0.5, env(ac, out, 0.08, 0.002, 0.25, 0.5));
  } },
  { id: "laser", nome: "Laser", dur: 0.5, fazer(ac, out) {
      osc(ac, "square", 1800, 120, 0, 0.4, env(ac, out, 0, 0.003, 0.3, 0.42));
  } },
  { id: "apito", nome: "Apito subindo", dur: 0.9, fazer(ac, out) {
      const o = osc(ac, "sine", 350, 1700, 0, 0.75, env(ac, out, 0, 0.03, 0.5, 0.8));
      const lfo = ac.createOscillator(); lfo.frequency.value = 7;
      const p = ac.createGain(); p.gain.value = 25; lfo.connect(p).connect(o.frequency); lfo.start(0); lfo.stop(0.9);
  } },
  { id: "badumtss", nome: "Ba-dum-tss", dur: 1.8, fazer(ac, out) {
      bumbo(ac, out, 0); bumbo(ac, out, 0.22);
      const n = ruido(ac, 1.4); const f = ac.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 6000;
      n.connect(f).connect(env(ac, out, 0.45, 0.003, 0.45, 1.2)); n.start(0.45);
  } },
  { id: "whoosh", nome: "Vush", dur: 0.9, fazer(ac, out) {
      const n = ruido(ac, 0.9); const f = ac.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 2;
      f.frequency.setValueAtTime(300, 0); f.frequency.exponentialRampToValueAtTime(3500, 0.4);
      f.frequency.exponentialRampToValueAtTime(400, 0.85);
      n.connect(f).connect(env(ac, out, 0, 0.3, 0.9, 0.55)); n.start(0);
  } },
  { id: "suspense", nome: "Suspense", dur: 2.6, fazer(ac, out) {
      [0, 0.55, 1.1].forEach((t, i) => {
        const g = env(ac, out, t, 0.02, 0.22, i === 2 ? 1.4 : 0.45);
        [73.4, 77.8, 110].forEach((fr) => osc(ac, "sawtooth", fr * (i === 2 ? 0.94 : 1), 0, t, i === 2 ? 1.4 : 0.45, g));
      });
  } },
  { id: "sirene", nome: "Sirene", dur: 2.2, fazer(ac, out) {
      const g = ac.createGain(); g.gain.value = 0.25; g.connect(out);
      const o = osc(ac, "triangle", 800, 0, 0, 2.1, g);
      const lfo = ac.createOscillator(); lfo.type = "triangle"; lfo.frequency.value = 1.6;
      const p = ac.createGain(); p.gain.value = 320; lfo.connect(p).connect(o.frequency); lfo.start(0); lfo.stop(2.2);
  } },
  { id: "tictac", nome: "Tic-tac", dur: 2.1, fazer(ac, out) {
      [0, 0.5, 1, 1.5].forEach((t, i) => {
        const n = ruido(ac, 0.05); const f = ac.createBiquadFilter(); f.type = "bandpass";
        f.frequency.value = i % 2 ? 1800 : 2600; f.Q.value = 8;
        n.connect(f).connect(env(ac, out, t, 0.001, 1, 0.05)); n.start(t);
      });
  } },
];

async function gerarSomBolso(id) {
  const s = SONS_BOLSO.find((x) => x.id === id);
  if (!s) throw new Error("Esse efeito não existe mais.");
  const SR = 44100;
  const off = new OfflineAudioContext(1, Math.ceil(s.dur * SR), SR);
  const mestre = off.createGain();
  mestre.gain.value = 0.9;
  mestre.connect(off.destination);
  s.fazer(off, mestre);
  return codificarWav(await off.startRendering());
}

/* ---------- recorte do áudio (WAV) ---------- */
async function audioDoVideo() {
  if (fonte.audioDecodificado) return fonte.audioDecodificado;
  try {
    fonte.audioDecodificado = await ctxAudio().decodeAudioData(await fonte.arquivo.arrayBuffer());
  } catch {
    throw new Error("Esse vídeo veio sem faixa de som. Se ele veio de um link, reinicie o servidor (iniciar.sh) para ele baixar o vídeo com áudio.");
  }
  return fonte.audioDecodificado;
}

function recorte(buf, inicio, dur, inverter) {
  const sr = buf.sampleRate;
  const a = Math.max(0, Math.floor(inicio * sr));
  const n = Math.max(1, Math.min(Math.floor(dur * sr), buf.length - a));
  const out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c).subarray(a, a + n);
    if (inverter) {
      const dst = out.getChannelData(c);
      for (let i = 0; i < n; i++) dst[i] = src[n - 1 - i];
    } else out.copyToChannel(src, c);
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

/* Muda a duração do som sem mudar o tom (WSOLA): recorta pedacinhos de ~40 ms do original, cada um
   no ponto em que melhor emenda com o anterior, e sobrepõe com janela suave. taxa 2 = metade do tempo. */
function esticarTempo(buf, taxa) {
  const sr = buf.sampleRate, nc = buf.numberOfChannels, n = buf.length;
  const N = 2 * Math.round(sr * 0.02);          // janela ~40 ms
  const Hs = N / 2;                              // passo na saída (50% de sobreposição)
  const Ha = Hs * taxa;                          // passo na entrada
  const tol = Math.round(sr * 0.01);             // procura a melhor emenda até ±10 ms
  const total = Math.max(1, Math.round(n / taxa));
  const ent = Array.from({ length: nc }, (_, c) => buf.getChannelData(c));
  const mono = new Float32Array(n);
  ent.forEach((ch) => { for (let i = 0; i < n; i++) mono[i] += ch[i]; });
  const sai = Array.from({ length: nc }, () => new Float32Array(total + N));
  const jan = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const corr = (a, b, passo) => { // semelhança entre mono[a..] e mono[b..] na sobreposição
    let s = 0;
    for (let i = 0; i < Hs; i += passo) s += mono[a + i] * mono[b + i];
    return s;
  };
  let anterior = 0; // onde começou o último pedaço usado na entrada
  for (let k = 0, o = 0; o < total; k++, o += Hs) {
    let pos = Math.round(k * Ha);
    if (k > 0) {
      const alvo = anterior + Hs; // continuação natural do pedaço anterior
      const de = Math.max(0, pos - tol), ate = Math.min(n - N, pos + tol);
      if (alvo + Hs <= n && de <= ate) {
        let melhor = -Infinity, m = pos;
        for (let p = de; p <= ate; p += 4) { const v = corr(alvo, p, 2); if (v > melhor) { melhor = v; m = p; } }
        for (let p = Math.max(de, m - 3); p <= Math.min(ate, m + 3); p++) { const v = corr(alvo, p, 1); if (v > melhor) { melhor = v; m = p; } }
        pos = m;
      }
    }
    pos = Math.max(0, Math.min(pos, n - 1));
    anterior = pos;
    for (let c = 0; c < nc; c++) {
      const e = ent[c], s = sai[c];
      for (let i = 0; i < N && pos + i < n; i++) s[o + i] += e[pos + i] * (k === 0 && i < Hs ? 1 : jan[i]);
    }
  }
  const out = new AudioBuffer({ length: total, numberOfChannels: nc, sampleRate: sr });
  sai.forEach((s, c) => out.copyToChannel(s.subarray(0, total), c));
  return out;
}

async function renderizarSom({ ini, dur, vel, direcao, estatica, duracaoFinal }) {
  const volume = +somEls.volume.value;
  let partes, taxa = 1, saida;
  if (somFonte === "video") {
    const buf = await audioDoVideo();
    const ida = () => recorte(buf, ini, dur, false), volta = () => recorte(buf, ini, dur, true);
    partes = direcao === "reverso" ? [volta()] : direcao === "bumerangue" ? [ida(), volta()] : [ida()];
    taxa = vel;
    if (ED.manterTom && vel !== 1) { // acelera/desacelera sem a voz ficar fina ou grossa
      partes = partes.map((p) => esticarTempo(p, vel));
      taxa = 1;
    }
    saida = duracaoFinal;
  } else {
    const { buffer, ini: a, fim: b } = somEscolhido;
    partes = [recorte(buffer, a, b - a, false)];
    saida = estatica ? b - a : duracaoFinal; // numa imagem parada, a figurinha dura o tempo do som
  }
  saida = Math.max(0.2, saida);
  const SR = 48000;
  const off = new OfflineAudioContext(1, Math.ceil(saida * SR), SR);
  const ganho = off.createGain();
  ganho.gain.setValueAtTime(volume, 0);
  ganho.gain.setValueAtTime(volume, Math.max(0, saida - 0.04));
  ganho.gain.linearRampToValueAtTime(0, saida); // evita estalo no fim
  ganho.connect(off.destination);
  let t = 0;
  for (const p of partes) {
    const src = off.createBufferSource();
    src.buffer = p;
    src.playbackRate.value = taxa;
    src.connect(ganho);
    src.start(t);
    t += p.duration / taxa;
  }
  const buffer = await off.startRendering();
  return { wav: codificarWav(buffer), buffer, duracao: saida };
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
  somEls.baixarMp4.disabled = somEls.baixarPar.disabled = true;
  somEls.compartilharMp4.hidden = true;
  somEls.botWrap.hidden = true;
  els.baixar.classList.replace("claro", "rosa");
}

async function aposGerar(res, info) {
  if (!somAtivo()) return;
  try {
    status("Preparando o som…");
    const { wav, buffer, duracao } = await renderizarSom(info);
    somSaida = { wav, buffer, gif: res.blob, quadros: res.quadros, fps: res.fps, nomeBase: res.nome.replace(/\.gif$/, "") };
    somEls.saidas.hidden = false;
    somEls.baixarPar.hidden = false;
    somEls.baixarMp4.textContent = "Baixar MP4 com som";
    somEls.infoSom.textContent = `Som de ${fmt(duracao)}.`;
    els.baixar.classList.replace("rosa", "claro");
    if (!servidorOnline) await verificarServidor();
    if (servidorOnline) {
      try { return await montarNoServidor(res); }
      catch (e) { console.warn("Servidor falhou, gravando no navegador", e); }
    }
    await gravarNoNavegador(duracao);
  } catch (e) {
    console.error(e);
    status("A figurinha saiu, mas o som falhou: " + e.message, "erro");
  }
}

async function montarNoServidor(res) {
  status("Montando o vídeo com som…");
  const r = await fetch(api("/api/som/montar"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      gif: await paraBase64(res.blob), wav: await paraBase64(somSaida.wav),
      fundo: ED.fundo === "cor" ? ED.corFundo : "#ffffff",
      ...(await quadrosParaEnvio(res.quadros)), fps: res.fps,
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro || "HTTP " + r.status);
  Object.assign(somSaida, {
    mp4: deBase64(j.mp4, "video/mp4"), webp: deBase64(j.webp, "image/webp"), ogg: deBase64(j.ogg, "audio/ogg"),
  });
  somEls.baixarMp4.disabled = somEls.baixarPar.disabled = false;
  const mp4File = new File([somSaida.mp4], somSaida.nomeBase + ".mp4", { type: "video/mp4" });
  somEls.compartilharMp4.hidden = !navigator.canShare?.({ files: [mp4File] });
  const bot = statusServidor?.bot;
  somEls.botWrap.hidden = !bot?.conectado;
  if (bot?.numero) somEls.botNum.textContent = "+" + bot.numero;
  somEls.infoSom.textContent += ` MP4 de ${kb(somSaida.mp4.size)}.`;
  status("Figurinha com som pronta.", "ok");
}

// quadros com as cores reais para o servidor (o GIF tem só 256 cores por quadro).
// WebP com transparência (Chrome/Edge/Android); onde o navegador não gera WebP, vai PNG.
async function quadrosParaEnvio(quadros) {
  if (!quadros?.length) return {};
  const cv = document.createElement("canvas");
  cv.width = quadros[0].width; cv.height = quadros[0].height;
  const c = cv.getContext("2d");
  const lista = [];
  let ext = "webp";
  for (const q of quadros) {
    c.clearRect(0, 0, cv.width, cv.height);
    c.drawImage(q, 0, 0);
    const b = await new Promise((ok) => cv.toBlob(ok, "image/webp", 0.92));
    if (b.type !== "image/webp") ext = "png";
    lista.push(await paraBase64(b));
  }
  return { quadros: lista, ext };
}

/* Vídeo com som feito no próprio navegador, sem tempo real: WebCodecs codifica H.264 + AAC e o
   mp4-muxer monta um MP4 "normal" (30 quadros/s constantes, índice no começo). O MP4 do MediaRecorder
   é fragmentado e, no celular, a captura do canvas costuma congelar: o WhatsApp mostrava só a 1ª imagem. */
const MP4MUXER_URL = "https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.1/build/mp4-muxer.mjs";
async function codificarMp4(duracao) {
  if (!window.VideoEncoder || !window.AudioEncoder || !window.VideoFrame || !window.AudioData) return null;
  const L = 512, FPS = 30;
  let vcfg = null;
  for (const codec of ["avc1.4d401f", "avc1.42e01f"]) { // Main 3.1, Baseline 3.1
    const cfg = { codec, width: L, height: L, bitrate: 2_500_000, framerate: FPS, avc: { format: "avc" } };
    if ((await VideoEncoder.isConfigSupported(cfg).catch(() => ({}))).supported) { vcfg = cfg; break; }
  }
  const buf = somSaida.buffer;
  const acfg = { codec: "mp4a.40.2", sampleRate: buf.sampleRate, numberOfChannels: buf.numberOfChannels, bitrate: 128_000 };
  if (!vcfg || !(await AudioEncoder.isConfigSupported(acfg).catch(() => ({}))).supported) return null;

  const { Muxer, ArrayBufferTarget } = await import(MP4MUXER_URL);
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width: L, height: L, frameRate: FPS },
    audio: { codec: "aac", sampleRate: buf.sampleRate, numberOfChannels: buf.numberOfChannels },
    fastStart: "in-memory", firstTimestampBehavior: "offset",
  });
  let falha = null;
  const venc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: (e) => (falha = e) });
  const aenc = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: (e) => (falha = e) });
  venc.configure(vcfg);
  aenc.configure(acfg);

  // vídeo
  const cv = document.createElement("canvas");
  cv.width = cv.height = L;
  const c = cv.getContext("2d");
  const fundo = ED.fundo === "cor" ? ED.corFundo : "#ffffff";
  const { quadros, fps } = somSaida;
  const total = Math.max(1, Math.round(duracao * FPS));
  for (let i = 0; i < total; i++) {
    if (falha) throw falha;
    c.fillStyle = fundo;
    c.fillRect(0, 0, L, L);
    c.drawImage(quadros[Math.floor((i / FPS) * fps + 1e-6) % quadros.length], 0, 0, L, L);
    const f = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    venc.encode(f, { keyFrame: i % FPS === 0 });
    f.close();
    while (venc.encodeQueueSize > 8) await new Promise((ok) => setTimeout(ok, 5));
  }

  // áudio, em blocos de 1024 amostras
  const SR = buf.sampleRate, nc = buf.numberOfChannels, n = buf.length;
  const canais = Array.from({ length: nc }, (_, k) => buf.getChannelData(k));
  for (let ini = 0; ini < n; ini += 1024) {
    const tam = Math.min(1024, n - ini);
    const dados = new Float32Array(tam * nc);
    canais.forEach((ch, k) => dados.set(ch.subarray(ini, ini + tam), k * tam));
    const a = new AudioData({ format: "f32-planar", sampleRate: SR, numberOfFrames: tam, numberOfChannels: nc,
                              timestamp: Math.round((ini * 1e6) / SR), data: dados });
    aenc.encode(a);
    a.close();
  }
  await venc.flush();
  await aenc.flush();
  if (falha) throw falha;
  muxer.finalize();
  venc.close(); aenc.close();
  return new Blob([muxer.target.buffer], { type: "video/mp4" });
}

// sem servidor: monta o MP4 no navegador; se não der, toca a animação num canvas e grava junto com o som
async function gravarNoNavegador(duracao) {
  try {
    status("Montando o vídeo com som…");
    const mp4 = somSaida.quadros?.length && (await codificarMp4(duracao));
    if (mp4) {
      Object.assign(somSaida, { mp4, ext: "mp4" });
      somEls.baixarMp4.disabled = false;
      somEls.baixarMp4.textContent = "Baixar MP4 com som";
      somEls.baixarPar.hidden = true;
      const f = new File([mp4], somSaida.nomeBase + ".mp4", { type: "video/mp4" });
      somEls.compartilharMp4.hidden = !navigator.canShare?.({ files: [f] });
      somEls.infoSom.textContent += ` MP4 de ${kb(mp4.size)}, feito no navegador.`;
      return status("Figurinha com som pronta.", "ok");
    }
  } catch (e) { console.warn("WebCodecs falhou, gravando em tempo real", e); }
  await gravarEmTempoReal(duracao);
}

async function gravarEmTempoReal(duracao) {
  const tipos = ['video/mp4;codecs="avc1.42E01E,mp4a.40.2"', "video/mp4", 'video/webm;codecs="vp9,opus"', "video/webm"];
  const mime = window.MediaRecorder && tipos.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime || !somSaida.quadros?.length) {
    somEls.infoSom.textContent = "Para o vídeo com som, ligue o servidor ou use o Chrome.";
    return status("Figurinha gerada. Este navegador não grava vídeo com som.", "aviso");
  }
  status(`Gravando o vídeo com som (${fmt(duracao)})…`);
  const cv = document.createElement("canvas");
  cv.width = cv.height = 512;
  // precisa estar na página: fora dela, no celular, o captureStream fica no primeiro quadro
  cv.style.cssText = "position:fixed;left:0;top:0;width:64px;height:64px;opacity:.01;pointer-events:none;z-index:-1";
  document.body.append(cv);
  const c = cv.getContext("2d");
  const fundo = ED.fundo === "cor" ? ED.corFundo : "#ffffff";
  const ac = ctxAudio();
  await ac.resume();
  const dest = ac.createMediaStreamDestination();
  const src = ac.createBufferSource();
  src.buffer = somSaida.buffer;
  src.connect(dest);
  const stream = cv.captureStream(30);
  stream.addTrack(dest.stream.getAudioTracks()[0]);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
  const partes = [];
  rec.ondataavailable = (e) => e.data.size && partes.push(e.data);
  const { quadros, fps } = somSaida;
  const desenhar = (t) => {
    c.fillStyle = fundo;
    c.fillRect(0, 0, 512, 512);
    c.drawImage(quadros[Math.floor(t * fps) % quadros.length], 0, 0, 512, 512);
  };
  desenhar(0);
  const pronto = new Promise((ok) => (rec.onstop = ok));
  rec.start();
  const comeco = ac.currentTime;
  src.start();
  await new Promise((ok) => {
    const passo = () => {
      const t = ac.currentTime - comeco;
      desenhar(t);
      if (t >= duracao + 0.05) return ok();
      requestAnimationFrame(passo);
    };
    passo();
  });
  rec.stop();
  await pronto;
  cv.remove();
  const ehMp4 = mime.startsWith("video/mp4");
  somSaida.mp4 = new Blob(partes, { type: ehMp4 ? "video/mp4" : "video/webm" });
  somSaida.ext = ehMp4 ? "mp4" : "webm";
  somEls.baixarMp4.disabled = false;
  somEls.baixarMp4.textContent = ehMp4 ? "Baixar MP4 com som" : "Baixar vídeo com som (WebM)";
  somEls.baixarPar.hidden = true;
  const f = new File([somSaida.mp4], somSaida.nomeBase + "." + somSaida.ext, { type: somSaida.mp4.type });
  somEls.compartilharMp4.hidden = !navigator.canShare?.({ files: [f] });
  somEls.infoSom.textContent += ` Vídeo de ${kb(somSaida.mp4.size)}, feito no navegador.` +
    (ehMp4 ? "" : " Se o WhatsApp não aceitar WebM, abra no Chrome ou ligue o servidor.");
  status("Figurinha com som pronta.", "ok");
}

const extVideo = () => somSaida?.ext || "mp4";
somEls.baixarMp4.addEventListener("click", () => somSaida?.mp4 && baixar(somSaida.mp4, somSaida.nomeBase + "." + extVideo()));
somEls.baixarPar.addEventListener("click", () => {
  if (!somSaida?.webp) return;
  baixar(somSaida.webp, somSaida.nomeBase + ".webp");
  setTimeout(() => baixar(somSaida.ogg, somSaida.nomeBase + ".ogg"), 500);
});
somEls.compartilharMp4.addEventListener("click", async () => {
  try {
    await navigator.share({ files: [new File([somSaida.mp4], somSaida.nomeBase + "." + extVideo(), { type: somSaida.mp4.type })] });
  } catch (e) { if (e.name !== "AbortError") status("Não deu para compartilhar: " + e.message, "erro"); }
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
  if (para.length < 12) return status("Digite seu número com DDD, por exemplo 67 99999-9999.", "erro");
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
    status("Enviada. Confira a conversa com o bot no WhatsApp.", "ok");
  } catch (e) {
    status("O bot não conseguiu enviar: " + e.message, "erro");
  } finally {
    somEls.botEnviar.disabled = false;
  }
});

/* ---------- eventos e início ---------- */
somEls.formBusca.addEventListener("submit", (e) => { e.preventDefault(); buscarSons(somEls.busca.value); });
somEls.mais.addEventListener("click", mostrarMaisSons);
somEls.volume.addEventListener("input", () => { somEls.outVolume.textContent = Math.round(+somEls.volume.value * 100) + "%"; marcarDesatualizado(); });
try { somEls.botNumero.value = localStorage.getItem(SOM_LS.numero) || ""; } catch {}

// acompanha o estado do servidor (o app.js verifica ao abrir e quando precisa)
const _verificarServidor = verificarServidor;
verificarServidor = async (...a) => {
  const antes = servidorOnline;
  await _verificarServidor(...a);
  if (antes !== servidorOnline) { desenharEstantes(); atualizarSom(); }
};
prontoServidor.then(() => {
  abrirEstante(servidorOnline ? "em-alta" : "bolso");
  atualizarSom();
});
