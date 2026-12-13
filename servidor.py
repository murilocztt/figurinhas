#!/usr/bin/env python3
"""
servidor.py - Servidor local do Figurinha Maker.

Serve a interface em http://localhost:8787 e expõe /api/midia?url=..., que pega a
mídia de links diretos OU de páginas de redes sociais (Instagram, TikTok, X,
YouTube, Reddit, Pinterest, Facebook...) e devolve o arquivo para o navegador.

Ordem de tentativas:
  1. Link direto (imagem/vídeo/GIF)
  2. yt-dlp        -> vídeos e GIFs de quase todas as redes
  3. gallery-dl    -> imagens/carrosséis (Instagram, X, Pinterest...), se instalado
  4. cobalt        -> sua própria instância, se COBALT_URL estiver definido
  5. Metatags og:video / og:image / twitter:image da página

Instalação:
  pip install requests "yt-dlp[default]" gallery-dl deno

Uso:
  python servidor.py
  python servidor.py --cookies chrome     # usa o login do seu navegador (Instagram costuma exigir)
  python servidor.py --porta 9000

Opcional (instância própria do cobalt):
  COBALT_URL=https://seu-cobalt.exemplo.com COBALT_KEY=sua-chave python servidor.py
"""
import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlparse

import requests

PASTA = Path(__file__).resolve().parent
LIMITE_MB = 150  # cabe um vídeo de 10 min em 480p
LIMITE_MIN = 10  # vídeos mais longos são recusados antes de baixar (poupa o servidor)
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
EXTS_MIDIA = {".gif", ".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm", ".mov", ".m4v", ".apng",
              ".mp3", ".ogg", ".opus", ".m4a", ".wav"}

ARGS = None


class FalhaMidia(Exception):
    pass


# ---------------------------------------------------------------- extratores
def tentar_direto(url, pasta):
    r = requests.get(url, headers={"User-Agent": UA}, stream=True, timeout=20)
    r.raise_for_status()
    tipo = r.headers.get("Content-Type", "").split(";")[0].strip()
    if not tipo.startswith(("image/", "video/", "audio/")):
        r.close()
        return None, r.url
    ext = mimetypes.guess_extension(tipo) or ".bin"
    return salvar_stream(r, pasta / f"direto{ext}"), r.url


def salvar_stream(resposta, destino):
    total = 0
    with open(destino, "wb") as f:
        for parte in resposta.iter_content(1 << 16):
            total += len(parte)
            if total > LIMITE_MB * 1024 * 1024:
                raise FalhaMidia(f"Arquivo maior que {LIMITE_MB} MB.")
            f.write(parte)
    return destino


def tentar_ytdlp(url, pasta):
    try:
        import yt_dlp
    except ImportError:
        return None
    tem_ffmpeg = bool(shutil.which("ffmpeg"))
    opts = {
        "outtmpl": str(pasta / "ytdlp.%(ext)s"),
        # vídeo COM áudio (para usar o som original). X e YouTube mandam vídeo e áudio
        # separados: o ffmpeg junta num MP4. 480p basta para uma figurinha de 512 px.
        "format": ("bv*[height<=480][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=480]+ba/b[height<=480]/"
                   "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b") if tem_ffmpeg else
                  "b[height<=720]/b/bv*[height<=720]/bv*",
        "merge_output_format": "mp4",
        "quiet": True, "no_warnings": True, "noprogress": True, "noplaylist": True,
        "playlist_items": "1", "max_filesize": LIMITE_MB * 1024 * 1024,
        "http_headers": {"User-Agent": UA},
    }
    if ARGS.cookies:
        opts["cookiesfrombrowser"] = (ARGS.cookies,)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)  # só os dados: confere a duração antes
            if info.get("_type") == "playlist" and info.get("entries"):
                info = next(iter(info["entries"]))
            conferir_duracao(info.get("duration"))
            ydl.process_ie_result(info, download=True)
    except FalhaMidia:
        raise
    except Exception as e:
        print(f"  yt-dlp: {str(e).splitlines()[0][:160]}")
        return None
    return primeiro_arquivo(pasta, "ytdlp")


def tentar_gallerydl(url, pasta):
    exe = shutil.which("gallery-dl")
    cmd = [exe] if exe else [sys.executable, "-m", "gallery_dl"]
    destino = pasta / "gdl"
    destino.mkdir()
    extra = ["--cookies-from-browser", ARGS.cookies] if ARGS.cookies else []
    try:
        subprocess.run(cmd + ["-q", "--range", "1", "-D", str(destino), *extra, url],
                       check=True, timeout=90, capture_output=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, FileNotFoundError) as e:
        print(f"  gallery-dl: {type(e).__name__}")
        return None
    return primeiro_arquivo(destino)


def tentar_cobalt(url, pasta):
    base = os.environ.get("COBALT_URL")
    if not base:
        return None
    cab = {"Accept": "application/json", "Content-Type": "application/json"}
    if os.environ.get("COBALT_KEY"):
        cab["Authorization"] = "Api-Key " + os.environ["COBALT_KEY"]
    try:
        r = requests.post(base.rstrip("/") + "/", json={"url": url}, headers=cab, timeout=30)
        dados = r.json()
    except Exception as e:
        print(f"  cobalt: {e}")
        return None
    link = dados.get("url")
    if dados.get("status") == "picker" and dados.get("picker"):
        link = dados["picker"][0].get("url")
    if not link:
        print(f"  cobalt: {dados.get('error', dados.get('status'))}")
        return None
    resp = requests.get(link, headers={"User-Agent": UA}, stream=True, timeout=60)
    nome = dados.get("filename") or "cobalt.mp4"
    return salvar_stream(resp, pasta / ("cobalt" + Path(nome).suffix))


def tentar_metatags(url, pasta):
    try:
        html = requests.get(url, headers={"User-Agent": UA}, timeout=20).text
    except requests.RequestException:
        return None
    for prop in ("og:video:secure_url", "og:video:url", "og:video", "twitter:player:stream",
                 "og:image:secure_url", "og:image", "twitter:image"):
        m = (re.search(rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop)}["\'][^>]+content=["\']([^"\']+)', html, re.I)
             or re.search(rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']{re.escape(prop)}["\']', html, re.I))
        if m:
            alvo = urljoin(url, m.group(1).replace("&amp;", "&"))
            try:
                arq, _ = tentar_direto(alvo, pasta)
                if arq:
                    return arq
            except requests.RequestException:
                continue
    return None


def primeiro_arquivo(pasta, prefixo=""):
    for p in sorted(Path(pasta).rglob(f"{prefixo}*")):
        if p.is_file() and p.suffix.lower() in EXTS_MIDIA:
            return p
    return None


def conferir_duracao(segundos):
    if segundos and segundos > LIMITE_MIN * 60:
        m, s = divmod(int(segundos), 60)
        raise FalhaMidia(f"Esse vídeo tem {m}:{s:02d}. O limite é {LIMITE_MIN} minutos: "
                         "corte o trecho que você quer antes de mandar.")


def obter_midia(url, pasta):
    arq, origem = _obter_midia(url, pasta)
    if arq.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".apng"}:
        conferir_duracao(duracao_midia(arq))  # vale para qualquer caminho (direto, gallery-dl…)
    return arq, origem


def _obter_midia(url, pasta):
    try:
        arq, final = tentar_direto(url, pasta)
        if arq:
            return arq, "direto"
        url = final  # segue redirecionamentos de links curtos (vm.tiktok, t.co...)
    except requests.RequestException as e:
        print(f"  direto: {e}")

    for nome, func in (("yt-dlp", tentar_ytdlp), ("gallery-dl", tentar_gallerydl),
                       ("cobalt", tentar_cobalt), ("metatags", tentar_metatags)):
        arq = func(url, pasta)
        if arq:
            return arq, nome
    raise FalhaMidia("Não encontrei mídia nesse link. Se for Instagram/Facebook, "
                     "rode o servidor com --cookies chrome (ou o navegador onde você está logado).")


# ---------------------------------------------------------------- sons
import base64
import html as html_lib

PASTA_SONS = PASTA / "sons"
EXTS_AUDIO = {".mp3", ".ogg", ".opus", ".wav", ".m4a", ".aac", ".flac", ".webm"}
MYI = "https://www.myinstants.com"
BOT_URL = os.environ.get("BOT_URL", "http://127.0.0.1:8788")
PADROES_AUDIO_MYI = [
    r"preload\(\s*['\"]([^'\"]+\.(?:mp3|ogg|wav|m4a))['\"]",
    r"play\(\s*['\"]([^'\"]+\.(?:mp3|ogg|wav|m4a))['\"]",
    r"<audio[^>]+src=[\"']([^\"']+)[\"']",
    r"[\"'](/media/sounds/[^\"']+\.(?:mp3|ogg|wav|m4a))[\"']",
]


def buscar_myinstants(termo, pagina=1):
    r = requests.get(f"{MYI}/pt/search/", params={"name": termo, "page": pagina},
                     headers={"User-Agent": UA}, timeout=20)
    if r.status_code == 404:
        return []
    r.raise_for_status()
    return extrair_sons(r.text)


# listas prontas do MyInstants: "em-alta" (Brasil), "mundo", "recentes" ou uma categoria
CATEGORIAS_MYI = {"memes", "reactions", "sound effects", "whatsapp audios", "games", "tiktok trends",
                  "viral", "television", "movies", "music", "sports", "anime & manga", "pranks", "politics"}


def lista_myinstants(lista, pagina=1):
    caminhos = {"em-alta": "/pt/index/br/", "mundo": "/pt/index/us/", "recentes": "/pt/recent/"}
    if lista in caminhos:
        caminho = caminhos[lista]
    elif lista in CATEGORIAS_MYI:
        caminho = f"/pt/categories/{lista}/br/"
    else:
        raise ValueError("lista desconhecida")
    r = requests.get(MYI + caminho, params={"page": pagina} if pagina > 1 else None,
                     headers={"User-Agent": UA}, timeout=20)
    if r.status_code == 404:
        return []
    r.raise_for_status()
    return extrair_sons(r.text)


def extrair_sons(html):
    """Lê a página de busca do MyInstants: nome, página do som e (se vier) o mp3."""
    sons, vistos = [], set()
    blocos = re.split(r'<div[^>]+class="instant(?:\s[^"]*)?"', html)[1:]
    for b in blocos:
        a = re.search(r'<a[^>]+href="(/(?:[a-z-]+/)?instant/[^"]+)"[^>]*>(.*?)</a>', b, re.S)
        if not a:
            continue
        pagina = urljoin(MYI, a.group(1))
        if pagina in vistos:
            continue
        vistos.add(pagina)
        nome = html_lib.unescape(re.sub(r"<[^>]+>", "", a.group(2))).strip()
        m = re.search(r"play\(\s*['\"]([^'\"]+\.(?:mp3|ogg|wav|m4a))", b)
        sons.append({"nome": nome or a.group(1).strip("/").split("/")[-1],
                     "pagina": pagina, "audio": urljoin(MYI, m.group(1)) if m else None})
    if not sons:  # layout mudou: pega qualquer link de som
        for href, txt in re.findall(r'href="(/(?:[a-z-]+/)?instant/[^"]+)"[^>]*>(.*?)</a>', html, re.S):
            pagina = urljoin(MYI, href)
            nome = html_lib.unescape(re.sub(r"<[^>]+>", "", txt)).strip()
            if nome and pagina not in vistos:
                vistos.add(pagina)
                sons.append({"nome": nome, "pagina": pagina, "audio": None})
    return sons[:60]


def baixar_som(url, pasta):
    """Página ou mp3 do MyInstants, link direto de áudio ou até um vídeo de rede social."""
    caminho = urlparse(url).path
    host = (urlparse(url).hostname or "").lower()
    if host.endswith("myinstants.com") and not re.search(r"\.(mp3|ogg|wav|m4a)$", caminho, re.I):
        html = requests.get(url, headers={"User-Agent": UA}, timeout=20).text
        achado = next((m for p in PADROES_AUDIO_MYI if (m := re.search(p, html, re.I))), None)
        if not achado:
            raise FalhaMidia("Não achei o áudio nessa página do MyInstants.")
        url = urljoin(url, achado.group(1))
    if host.endswith("myinstants.com"):
        r = requests.get(url, headers={"User-Agent": UA, "Referer": MYI + "/"}, stream=True, timeout=20)
        r.raise_for_status()
        ext = Path(urlparse(url).path).suffix or ".mp3"
        return salvar_stream(r, pasta / f"som{ext}")
    arq, _ = obter_midia(url, pasta)  # link de vídeo/áudio qualquer
    return arq


def sons_locais():
    if not PASTA_SONS.is_dir():
        return []
    return [{"nome": p.stem.replace("_", " ").replace("-", " "), "arquivo": p.name}
            for p in sorted(PASTA_SONS.iterdir(), key=lambda p: p.name.lower())
            if p.is_file() and p.suffix.lower() in EXTS_AUDIO]


def duracao_midia(arq):
    try:
        saida = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                "-of", "csv=p=0", str(arq)], capture_output=True, text=True, timeout=20)
        return float(saida.stdout.strip())
    except (ValueError, subprocess.SubprocessError, FileNotFoundError):
        return 0.0


def ff(*args):
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *map(str, args)],
                   check=True, timeout=120, capture_output=True)


def montar_figurinha_som(gif, wav, fundo, quadros=None, ext="webp", fps=12):
    """Quadros (ou o GIF, se vierem só ele) + WAV (já recortado no navegador) -> MP4 com som,
    WebP animado e OGG/Opus. Os quadros chegam com as cores reais (o GIF tem só 256 por quadro),
    então o vídeo sai sem as manchas da paleta do GIF."""
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        (t / "in.wav").write_bytes(wav)
        dur = min(max(duracao_midia(t / "in.wav"), 0.3), 10)

        if quadros:
            for i, q in enumerate(quadros):
                (t / f"q{i:04d}.{ext}").write_bytes(q)
            # repete a sequência até o fim do som
            entrada = ["-stream_loop", -1, "-framerate", fps, "-i", t / f"q%04d.{ext}"]
        else:
            (t / "in.gif").write_bytes(gif)
            entrada = ["-ignore_loop", 0, "-i", t / "in.gif"]

        # áudio no formato das figurinhas/notas de voz do WhatsApp
        ff("-i", t / "in.wav", "-vn", "-ac", 1, "-ar", 48000, "-c:a", "libopus", "-b:a", "48k", t / "som.ogg")

        # MP4 para o editor oficial (sem transparência: usa a cor de fundo). Feito para o WhatsApp e
        # celulares aceitarem: 30 quadros/s constantes, perfil Main sem B-frames (sem "edit list",
        # que faz alguns apps mostrarem só o primeiro quadro), quadro-chave a cada segundo, AAC estéreo.
        cor = fundo if re.fullmatch(r"#[0-9a-fA-F]{6}", fundo or "") else "#ffffff"
        ff("-f", "lavfi", "-i", f"color=c=0x{cor[1:]}:s=512x512:r=30",
           *entrada, "-i", t / "in.wav",
           "-filter_complex", "[1:v]fps=30,scale=512:512:flags=lanczos[g];"
                              "[0:v][g]overlay=format=auto,format=yuv420p[v]",
           "-map", "[v]", "-map", "2:a", "-t", f"{dur:.3f}",
           "-c:v", "libx264", "-preset", "medium", "-crf", 20, "-profile:v", "main", "-level", "3.1",
           "-bf", 0, "-g", 30, "-r", 30, "-fps_mode", "cfr", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "128k", "-ar", 44100, "-ac", 2,
           "-map_metadata", -1, "-movflags", "+faststart", t / "figurinha.mp4")

        # WebP animado (mantém transparência) para o par .webp + .ogg
        vf = ("fps=15," if fps > 15 or not quadros else "") + "scale=512:512:flags=lanczos"
        for q in (75, 60, 45, 30):
            ff(*entrada, "-t", f"{dur:.3f}", "-vf", vf, "-c:v", "libwebp", "-lossless", 0,
               "-q:v", q, "-loop", 0, "-an", t / "figurinha.webp")
            if (t / "figurinha.webp").stat().st_size <= 900_000:
                break

        b64 = lambda n: base64.b64encode((t / n).read_bytes()).decode()
        return {"duracao": round(dur, 2), "mp4": b64("figurinha.mp4"),
                "webp": b64("figurinha.webp"), "ogg": b64("som.ogg")}


def status_bot():
    try:
        return requests.get(BOT_URL + "/status", timeout=0.7).json()
    except Exception:
        return None


# ---------------------------------------------------------------- servidor
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(PASTA), **kw)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "X-Origem, X-Nome, X-Aviso")
        super().end_headers()

    def autorizado(self, rota):
        """Com --token, só entra quem abriu o link com ?k=TOKEN (vira cookie)."""
        if not ARGS.token:
            return True
        if f"fm={ARGS.token}" in (self.headers.get("Cookie") or ""):
            return True
        chave_ok = parse_qs(rota.query).get("k", [""])[0] == ARGS.token
        if rota.path.startswith("/api/"):
            # chamadas vindas do GitHub Pages: a chave vem em ?k= (cookie não atravessa sites)
            if chave_ok:
                return True
            self.json(403, {"erro": "Chave de acesso inválida. Peça o link atualizado a quem roda o servidor."})
            return False
        if chave_ok:
            self.send_response(302)
            self.send_header("Set-Cookie", f"fm={ARGS.token}; Path=/; Max-Age=2592000; SameSite=Lax")
            self.send_header("Location", rota.path or "/")
            self.end_headers()
            return False
        self.send_response(403)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write("<h3>Acesso negado. Abra o link completo mostrado no terminal (com ?k=…).</h3>".encode())
        return False

    def do_GET(self):
        rota = urlparse(self.path)
        if not self.autorizado(rota):
            return
        q = {k: v[0] for k, v in parse_qs(rota.query).items()}
        if rota.path == "/api/status":
            return self.json(200, {"ok": True, "cookies": ARGS.cookies,
                                   "cobalt": bool(os.environ.get("COBALT_URL")),
                                   "sons_locais": len(sons_locais()), "bot": status_bot()})
        if rota.path == "/api/midia":
            return self.midia(q.get("url", ""))
        if rota.path == "/api/sons/buscar":
            try:
                return self.json(200, {"sons": buscar_myinstants(q.get("q", "").strip()[:80] or "meme",
                                                                int(q.get("p", "1") or 1))})
            except Exception as e:
                return self.json(502, {"erro": f"Não consegui buscar no MyInstants ({type(e).__name__})."})
        if rota.path == "/api/sons/lista":
            try:
                return self.json(200, {"sons": lista_myinstants(q.get("c", "em-alta"),
                                                                max(1, int(q.get("p", "1") or 1)))})
            except ValueError:
                return self.json(400, {"erro": "Lista de sons desconhecida."})
            except Exception as e:
                return self.json(502, {"erro": f"Não consegui abrir o MyInstants ({type(e).__name__})."})
        if rota.path == "/api/sons/audio":
            return self.som_remoto(q.get("url", ""))
        if rota.path == "/api/sons/locais":
            return self.json(200, {"sons": sons_locais()})
        if rota.path == "/api/sons/local":
            nomes = {s["arquivo"] for s in sons_locais()}
            arquivo = q.get("arquivo", "")
            if arquivo not in nomes:  # só arquivos listados (sem ../)
                return self.json(404, {"erro": "Som não encontrado."})
            return self.enviar_arquivo(PASTA_SONS / arquivo)
        if rota.path.endswith(".py") or rota.path.startswith("/sons/") or rota.path.startswith("/bot/"):
            return self.send_error(404)
        return super().do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def do_POST(self):
        rota = urlparse(self.path)
        if not self.autorizado(rota):
            return
        tamanho = int(self.headers.get("Content-Length") or 0)
        if tamanho > 40 * 1024 * 1024:
            return self.json(413, {"erro": "Arquivo grande demais."})
        try:
            dados = json.loads(self.rfile.read(tamanho) or b"{}")
            gif = base64.b64decode(dados.get("gif", ""))
            wav = base64.b64decode(dados.get("wav", ""))
        except Exception:
            return self.json(400, {"erro": "Pedido inválido."})
        if not gif or not wav:
            return self.json(400, {"erro": "Faltou a figurinha ou o som."})

        if rota.path == "/api/som/montar":
            try:
                quadros, ext, fps = None, "webp", 12
                if isinstance(dados.get("quadros"), list) and 0 < len(dados["quadros"]) <= 600:
                    ext = dados.get("ext") if dados.get("ext") in ("webp", "png", "jpg") else "png"
                    fps = min(max(int(dados.get("fps") or 12), 1), 60)
                    quadros = [base64.b64decode(q) for q in dados["quadros"]]
                return self.json(200, montar_figurinha_som(gif, wav, dados.get("fundo", ""), quadros, ext, fps))
            except ValueError:
                return self.json(400, {"erro": "Quadros inválidos."})
            except subprocess.CalledProcessError as e:
                return self.json(500, {"erro": "ffmpeg falhou: " + e.stderr.decode(errors="ignore")[-300:]})
        if rota.path == "/api/bot/enviar":
            try:
                r = requests.post(BOT_URL + "/enviar", json={
                    "gif": dados["gif"], "wav": dados["wav"], "para": str(dados.get("para", "")),
                }, timeout=180)
                return self.json(r.status_code, r.json())
            except requests.RequestException:
                return self.json(503, {"erro": "O bot não está rodando."})
        return self.json(404, {"erro": "Rota desconhecida."})

    def som_remoto(self, url):
        if not re.match(r"^https?://", url):
            return self.json(400, {"erro": "URL inválida."})
        print(f"♪ {url}")
        with tempfile.TemporaryDirectory() as tmp:
            try:
                arq = baixar_som(url, Path(tmp))
            except FalhaMidia as e:
                return self.json(422, {"erro": str(e)})
            except Exception as e:
                return self.json(502, {"erro": f"Não consegui baixar o som ({type(e).__name__})."})
            return self.enviar_arquivo(arq)

    def enviar_arquivo(self, arq):
        dados = Path(arq).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(str(arq))[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("X-Nome", Path(arq).name)
        self.end_headers()
        self.wfile.write(dados)

    def midia(self, url):
        if not re.match(r"^https?://", url):
            return self.json(400, {"erro": "URL inválida."})
        print(f"→ {url}")
        with tempfile.TemporaryDirectory() as tmp:
            try:
                arq, origem = obter_midia(url, Path(tmp))
            except FalhaMidia as e:
                return self.json(422, {"erro": str(e)})
            except Exception as e:
                return self.json(500, {"erro": f"{type(e).__name__}: {e}"})
            tipo = mimetypes.guess_type(arq.name)[0] or "application/octet-stream"
            dados = arq.read_bytes()
            print(f"  ok via {origem}: {arq.name} ({len(dados) // 1024} KB)")
            self.send_response(200)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Length", str(len(dados)))
            self.send_header("X-Origem", origem)
            if origem == "metatags" and tipo.startswith("image/"):
                self.send_header("X-Aviso", "capa")
                print("  atenção: só encontrei a imagem de capa, não o vídeo")
            self.send_header("X-Nome", arq.name)
            self.end_headers()
            self.wfile.write(dados)

    def json(self, codigo, obj):
        corpo = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def log_message(self, *a):
        pass


def ip_local():
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # não envia nada; só descobre a interface de saída
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def mostrar_qr(texto):
    try:
        import qrcode
        qr = qrcode.QRCode(border=1)
        qr.add_data(texto)
        qr.print_ascii(invert=True)
    except ImportError:
        pass


def main():
    global ARGS
    ap = argparse.ArgumentParser(description="Servidor local do Figurinha Maker")
    ap.add_argument("--porta", type=int, default=8787)
    ap.add_argument("--cookies", help="navegador para ler cookies: chrome, edge, firefox, brave...")
    ap.add_argument("--rede", action="store_true", help="aceitar conexões de outros aparelhos do Wi-Fi")
    ap.add_argument("--token", help="exigir esta chave de acesso (?k=TOKEN no link)")
    ARGS = ap.parse_args()
    if ARGS.rede and not ARGS.token:
        import secrets
        ARGS.token = secrets.token_urlsafe(8)

    # deixa o yt-dlp achar o Deno instalado no ambiente do projeto (.venv/bin/deno)
    os.environ["PATH"] = str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", "")
    if not shutil.which("deno"):
        print("Aviso: Deno não encontrado. Vídeos do YouTube podem falhar. "
              "Instale com: pip install deno \"yt-dlp[default]\"")

    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("video/mp4", ".m4v")
    mimetypes.add_type("audio/ogg", ".opus")
    mimetypes.add_type("audio/mp4", ".m4a")
    srv = ThreadingHTTPServer(("0.0.0.0" if ARGS.rede else "127.0.0.1", ARGS.porta), Handler)
    sufixo = f"/?k={ARGS.token}" if ARGS.token else ""
    print(f"Figurinha Maker rodando em http://localhost:{ARGS.porta}{sufixo}  (Ctrl+C para sair)")
    if ARGS.rede:
        link = f"http://{ip_local()}:{ARGS.porta}{sufixo}"
        print(f"\nNo celular (mesmo Wi-Fi), abra: {link}")
        mostrar_qr(link)
        print("Obs.: sem HTTPS o botão Compartilhar e GIFs animados como fonte não funcionam. "
              "Para tudo funcionar use: ./iniciar.sh --publico\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
