/* Figurinha Maker - motor de desenho.
   Uma única função (desenharFigurinha) faz cada quadro: a prévia ao vivo e a exportação usam a mesma,
   então o que aparece na tela é o que sai no GIF. Tudo em frações do lado, para servir em 512 ou 384 px. */

const ED_PADRAO = {
  vel: 1, manterTom: true, direcao: "normal", fps: 12,
  movimento: "parado", forca: 1, efeitos: [],
  texto: { conteudo: "", estilo: "meme", anim: "nenhuma", tam: 0.14, cor: "#ffffff", x: 0.5, y: 0.84 },
  filtro: "normal", ajuste: "contain", zoom: 1, panX: 0, panY: 0,
  borda: 0, corBorda: "#ffffff", sombra: false,
  fundo: "transparente", corFundo: "#ffffff", lado: 512,
};
const ED = structuredClone(ED_PADRAO);

const FILTROS = {
  normal: "none",
  pb: "grayscale(1) contrast(1.15)",
  fritado: "saturate(4) contrast(2.2) brightness(1.1)",
  quente: "sepia(.35) saturate(1.5) hue-rotate(-12deg)",
  frio: "saturate(1.2) hue-rotate(25deg) brightness(1.05)",
  neon: "saturate(2.4) hue-rotate(170deg) contrast(1.3)",
};

// duração de uma volta de cada movimento (s)
const PERIODO_MOV = { tremer: 0.5, pulsar: 1, balancar: 1.2, pular: 0.8, gelatina: 0.9,
                      girar: 1.6, dramatico: 2, fugir: 2, flutuar: 2.4 };
const TINTA = "#16123a";
const FONTE_EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

const temTexto = () => ED.texto.conteudo.trim() !== "";
function temAnimacaoPropria() {
  return ED.movimento !== "parado" || ED.efeitos.length > 0 || (temTexto() && ED.texto.anim !== "nenhuma");
}
// numa imagem parada, a figurinha é um loop desse tamanho
function loopEstatico() {
  const p = PERIODO_MOV[ED.movimento] || 0;
  return Math.max(p, ED.efeitos.length || (temTexto() && ED.texto.anim !== "nenhuma") ? 2 : 0) || 2;
}

// fase 0..1 de algo com período "p", ajustada para caber um número inteiro de voltas em T (loop sem pulo)
function fase(t, T, p) {
  if (!T) return 0;
  const voltas = Math.max(1, Math.round(T / p));
  return ((t * voltas) / T) % 1;
}
const TAU = Math.PI * 2;
const suave = (x) => x * x * (3 - 2 * x);

/* ---------- movimento ---------- */
function transformacao(t, T) {
  const k = ED.forca;
  const m = ED.movimento;
  const p = fase(t, T, PERIODO_MOV[m] || 1);
  const r = { tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 };
  switch (m) {
    case "tremer":
      r.tx = (Math.sin(TAU * p * 3) * 0.6 + Math.sin(TAU * p * 7) * 0.4) * 0.025 * k;
      r.ty = Math.sin(TAU * p * 5) * 0.012 * k;
      r.rot = Math.sin(TAU * p * 4) * 0.05 * k;
      break;
    case "pulsar": { // tum-tum
      const b = Math.max(0, Math.sin(TAU * p * 2)) ** 6 * (p < 0.5 ? 1 : 0.6);
      r.sx = r.sy = 1 + 0.12 * k * b;
      break;
    }
    case "balancar":
      r.rot = Math.sin(TAU * p) * 0.16 * k;
      r.ty = Math.abs(Math.sin(TAU * p)) * -0.015 * k;
      break;
    case "pular": {
      const h = Math.abs(Math.sin(TAU * p * 0.5 + 0));
      r.ty = -h * 0.14 * k;
      const chao = 1 - Math.min(1, h * 4); // amassa ao tocar o chão
      r.sy = 1 - 0.12 * k * chao;
      r.sx = 1 + 0.1 * k * chao;
      break;
    }
    case "gelatina":
      r.sx = 1 + Math.sin(TAU * p * 2) * 0.09 * k;
      r.sy = 1 - Math.sin(TAU * p * 2) * 0.09 * k;
      break;
    case "girar":
      r.rot = TAU * p;
      r.sx = r.sy = 1 - 0.04 * k;
      break;
    case "dramatico": { // aproxima, segura, volta
      const z = p < 0.45 ? suave(p / 0.45) : p < 0.8 ? 1 : 1 - suave((p - 0.8) / 0.2);
      r.sx = r.sy = 1 + 0.45 * k * z;
      r.tx = Math.sin(TAU * p * 9) * 0.004 * k * z;
      break;
    }
    case "fugir": { // sai pela direita e volta pela esquerda
      const ida = p < 0.5 ? suave(p * 2) * 1.3 : -1.3 + suave((p - 0.5) * 2) * 1.3;
      r.tx = ida;
      r.ty = -Math.abs(Math.sin(TAU * p * 4)) * 0.03 * k;
      r.rot = Math.sin(TAU * p * 4) * 0.06 * k;
      break;
    }
    case "flutuar":
      r.ty = Math.sin(TAU * p) * 0.04 * k;
      r.rot = Math.sin(TAU * p + 1) * 0.04 * k;
      break;
  }
  return r;
}

/* ---------- camadas ---------- */
const camadas = {};
function camada(nome, lado) {
  let c = camadas[nome];
  if (!c) {
    const cv = document.createElement("canvas");
    c = camadas[nome] = { cv, ctx: cv.getContext("2d", { willReadFrequently: false }) };
  }
  if (c.cv.width !== lado) c.cv.width = c.cv.height = lado;
  return c;
}

// quadro da fonte já enquadrado, com filtro, contorno e sombra
function montarSujeito(origem, ow, oh, lado) {
  const base = camada("base", lado);
  const b = base.ctx;
  b.clearRect(0, 0, lado, lado);
  if (origem) {
    const ajusta = ED.ajuste === "cover" ? Math.max(lado / ow, lado / oh) : Math.min(lado / ow, lado / oh);
    // com contorno, encolhe um pouco para o contorno não cortar na borda
    const folga = ED.borda > 0 && ED.ajuste === "contain" ? 1 - ED.borda * 2.4 : 1;
    const esc = ajusta * ED.zoom * folga;
    const dw = ow * esc, dh = oh * esc;
    b.filter = FILTROS[ED.filtro] || "none";
    b.imageSmoothingQuality = "high";
    b.drawImage(origem, (lado - dw) / 2 + ED.panX * lado, (lado - dh) / 2 + ED.panY * lado, dw, dh);
    b.filter = "none";
  }
  if (!(ED.borda > 0)) return base.cv;

  // contorno: a silhueta desenhada em volta, pintada com a cor do contorno
  const sil = camada("silhueta", lado);
  const s = sil.ctx;
  s.clearRect(0, 0, lado, lado);
  s.globalCompositeOperation = "source-over";
  const r = ED.borda * lado;
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    s.drawImage(base.cv, Math.cos(a) * r, Math.sin(a) * r);
  }
  s.globalCompositeOperation = "source-in";
  s.fillStyle = ED.corBorda;
  s.fillRect(0, 0, lado, lado);
  s.globalCompositeOperation = "source-over";
  s.drawImage(base.cv, 0, 0);
  return sil.cv;
}

/* ---------- efeitos por cima (emojis) ---------- */
function emoji(ctx, ch, x, y, tam, lado, alfa = 1, rot = 0) {
  if (alfa <= 0.01 || tam <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alfa);
  ctx.translate(x * lado, y * lado);
  if (rot) ctx.rotate(rot);
  ctx.font = `${Math.round(tam * lado)}px ${FONTE_EMOJI}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ch, 0, 0);
  ctx.restore();
}

const EFEITOS = {
  suor(ctx, p, L) {
    emoji(ctx, "💦", 0.78, 0.18 + Math.sin(TAU * p) * 0.015, 0.14, L);
    emoji(ctx, "💧", 0.86, 0.26 + p * 0.2, 0.06, L, 1 - p);
  },
  lagrimas(ctx, p, L) {
    for (let i = 0; i < 3; i++) {
      const q = (p + i / 3) % 1;
      emoji(ctx, "💧", 0.36 - q * 0.03, 0.42 + q * 0.45, 0.065, L, 1 - q * 0.8);
      emoji(ctx, "💧", 0.64 + q * 0.03, 0.42 + q * 0.45, 0.065, L, 1 - q * 0.8);
    }
  },
  coracoes(ctx, p, L) {
    const xs = [0.14, 0.32, 0.55, 0.72, 0.88, 0.45];
    xs.forEach((x, i) => {
      const q = (p + i * 0.37) % 1;
      emoji(ctx, i % 2 ? "💕" : "❤️", x + Math.sin(TAU * (q + i * 0.2)) * 0.03, 1.02 - q * 1.05,
            0.07 + (i % 3) * 0.015, L, q < 0.8 ? 1 : (1 - q) * 5);
    });
  },
  brilho(ctx, p, L) {
    [[0.12, 0.15], [0.86, 0.12], [0.9, 0.62], [0.1, 0.7], [0.5, 0.06]].forEach(([x, y], i) => {
      const s = Math.max(0, Math.sin(TAU * (p + i * 0.21)));
      emoji(ctx, "✨", x, y, 0.1 * s, L, 1, p * 1.5);
    });
  },
  confuso(ctx, p, L) {
    emoji(ctx, "❓", 0.26, 0.12 + Math.sin(TAU * p) * 0.02, 0.12, L, 1, Math.sin(TAU * p) * 0.3);
    emoji(ctx, "❔", 0.74, 0.1 + Math.sin(TAU * p + 2) * 0.02, 0.1, L, 1, Math.sin(TAU * p + 2) * 0.3);
  },
  raiva(ctx, p, L) {
    emoji(ctx, "💢", 0.8, 0.17, 0.13 * (1 + 0.25 * Math.abs(Math.sin(TAU * p * 2))), L);
  },
  fogo() { /* desenhado fora do movimento, ver desenharFigurinha */ },
  sono(ctx, p, L) {
    for (let i = 0; i < 3; i++) {
      const q = (p + i / 3) % 1;
      emoji(ctx, "💤", 0.68 + q * 0.2, 0.32 - q * 0.26, 0.06 + q * 0.06, L, q < 0.75 ? 1 : (1 - q) * 4);
    }
  },
};

function desenharFogo(ctx, p, L) {
  for (let i = 0; i < 6; i++) {
    const s = 0.13 * (0.9 + 0.18 * Math.sin(TAU * (p * 2 + i * 0.29)));
    emoji(ctx, "🔥", 0.08 + i * 0.168, 0.95 - (s - 0.13) * 0.5, s, L);
  }
}

/* ---------- texto ---------- */
let caixaTexto = null; // última área do texto, em frações (para arrastar na prévia)

function quebrarLinhas(ctx, txt, max) {
  const linhas = [];
  txt.split("\n").forEach((par) => {
    let linha = "";
    par.split(/\s+/).filter(Boolean).forEach((p) => {
      const tenta = linha ? linha + " " + p : p;
      if (ctx.measureText(tenta).width > max && linha) { linhas.push(linha); linha = p; }
      else linha = tenta;
    });
    if (linha) linhas.push(linha);
  });
  return linhas;
}

function luminancia(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

function desenharTexto(ctx, t, T, L) {
  const tx = ED.texto;
  if (!temTexto()) { caixaTexto = null; return; }
  const p = fase(t, T, tx.anim === "palavras" ? 2 : 0.8);
  let conteudo = tx.estilo === "meme" ? tx.conteudo.toUpperCase() : tx.conteudo;

  const tam = tx.tam * L;
  const familia = tx.estilo === "meme" ? 'Anton, Impact, "Arial Black", sans-serif'
                                       : '"Bricolage Grotesque", system-ui, sans-serif';
  ctx.save();
  ctx.font = `${tx.estilo === "meme" ? 400 : 800} ${tam}px ${familia}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const todas = quebrarLinhas(ctx, conteudo, L * 0.88);
  const alturaLinha = tam * (tx.estilo === "meme" ? 1.08 : 1.12);
  const larg = Math.max(...todas.map((l) => ctx.measureText(l).width));
  const alt = alturaLinha * todas.length;
  const cx = tx.x * L, cy = tx.y * L;
  caixaTexto = { x: (cx - larg / 2) / L - 0.03, y: (cy - alt / 2) / L - 0.03, w: larg / L + 0.06, h: alt / L + 0.06 };

  // palavra por palavra: revela aos poucos e segura no fim
  let linhas = todas;
  if (tx.anim === "palavras") {
    const total = todas.join(" ").split(" ").length;
    let mostrar = Math.min(total, Math.floor(p * (total + 2)) + 1);
    linhas = todas.map((l) => {
      const ws = l.split(" ");
      const vis = ws.slice(0, Math.max(0, mostrar));
      mostrar -= ws.length;
      return vis.join(" ");
    });
  }

  ctx.translate(cx, cy);
  if (tx.anim === "pulsar") { const s = 1 + 0.08 * Math.sin(TAU * p); ctx.scale(s, s); }
  if (tx.anim === "tremer") {
    ctx.translate(Math.sin(TAU * p * 6) * L * 0.008, Math.cos(TAU * p * 9) * L * 0.006);
    ctx.rotate(Math.sin(TAU * p * 5) * 0.03);
  }
  if (tx.estilo === "bolha") ctx.rotate(-0.06);

  linhas.forEach((linha, i) => {
    if (!linha) return;
    const y = (i - (todas.length - 1) / 2) * alturaLinha;
    if (tx.estilo === "meme") {
      ctx.lineWidth = tam * 0.16;
      ctx.strokeStyle = "#000";
      ctx.strokeText(linha, 0, y);
      ctx.fillStyle = tx.cor;
      ctx.fillText(linha, 0, y);
    } else if (tx.estilo === "bolha") {
      ctx.lineWidth = tam * 0.5; ctx.strokeStyle = TINTA; ctx.strokeText(linha, 0, y);
      ctx.lineWidth = tam * 0.3; ctx.strokeStyle = "#fff"; ctx.strokeText(linha, 0, y);
      ctx.fillStyle = luminancia(tx.cor) > 0.85 ? TINTA : tx.cor;
      ctx.fillText(linha, 0, y);
    } else { // etiqueta: faixa de fundo com texto contrastante
      const w = ctx.measureText(todas[i]).width + tam * 0.7;
      const h = alturaLinha * 0.98;
      ctx.fillStyle = tx.cor;
      ctx.beginPath();
      ctx.roundRect(-w / 2, y - h / 2, w, h, h * 0.28);
      ctx.fill();
      ctx.fillStyle = luminancia(tx.cor) > 0.6 ? TINTA : "#ffffff";
      ctx.fillText(linha, 0, y + tam * 0.03);
    }
  });
  ctx.restore();
}

/* ---------- quadro completo ---------- */
// t: tempo dentro da figurinha (s); T: duração total do loop (0 = imagem parada)
function desenharFigurinha(ctx, lado, t, T, origem, ow, oh) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, lado, lado);
  if (ED.fundo === "cor") { ctx.fillStyle = ED.corFundo; ctx.fillRect(0, 0, lado, lado); }

  const sujeito = montarSujeito(origem, ow, oh, lado);
  const m = transformacao(t, T);
  const pe = fase(t, T, 1.2);

  ctx.save();
  ctx.translate(lado / 2 + m.tx * lado, lado / 2 + m.ty * lado);
  ctx.rotate(m.rot);
  ctx.scale(m.sx, m.sy);
  ctx.translate(-lado / 2, -lado / 2);
  if (ED.sombra) { // sombra dura (o GIF só tem transparência total ou nenhuma)
    ctx.shadowColor = "rgba(22,18,58,.9)";
    ctx.shadowOffsetX = lado * 0.012;
    ctx.shadowOffsetY = lado * 0.022;
  }
  ctx.drawImage(sujeito, 0, 0);
  ctx.shadowColor = "transparent";
  ED.efeitos.forEach((e) => EFEITOS[e]?.(ctx, pe, lado));
  ctx.restore();

  if (ED.efeitos.includes("fogo")) desenharFogo(ctx, pe, lado);
  desenharTexto(ctx, t, T, lado);
}
