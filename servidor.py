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
LIMITE_MB = 80
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
EXTS_MIDIA = {".gif", ".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm", ".mov", ".m4v", ".apng"}

ARGS = None


class FalhaMidia(Exception):
    pass


# ---------------------------------------------------------------- extratores
def tentar_direto(url, pasta):
    r = requests.get(url, headers={"User-Agent": UA}, stream=True, timeout=20)
    r.raise_for_status()
    tipo = r.headers.get("Content-Type", "").split(";")[0].strip()
    if not (tipo.startswith("image/") or tipo.startswith("video/")):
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
    opts = {
        "outtmpl": str(pasta / "ytdlp.%(ext)s"),
        # figurinha não tem som: aceita vídeo sem áudio (o YouTube quase não tem mais
        # arquivos com áudio+vídeo juntos). Nada para juntar, então não depende de merge.
        "format": ("bv*[height<=720][ext=mp4]/bv*[height<=720]/b[height<=720]/"
                   "bv*[ext=mp4]/bv*/b"),
        "quiet": True, "no_warnings": True, "noprogress": True, "noplaylist": True,
        "playlist_items": "1", "max_filesize": LIMITE_MB * 1024 * 1024,
        "http_headers": {"User-Agent": UA},
    }
    if ARGS.cookies:
        opts["cookiesfrombrowser"] = (ARGS.cookies,)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([url])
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


def obter_midia(url, pasta):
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
        if rota.path == "/api/status":
            return self.json(200, {"ok": True, "cookies": ARGS.cookies,
                                   "cobalt": bool(os.environ.get("COBALT_URL"))})
        if rota.path == "/api/midia":
            return self.midia(parse_qs(rota.query).get("url", [""])[0])
        if rota.path.endswith(".py"):
            return self.send_error(404)
        return super().do_GET()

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
