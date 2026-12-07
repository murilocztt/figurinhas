#!/usr/bin/env bash
# Figurinha Maker - inicializador para Ubuntu/Linux
#   ./iniciar.sh                 -> só no seu computador (http://localhost:8787)
#   ./iniciar.sh --publico       -> abre um túnel HTTPS para você e seus amigos usarem
#                                   (e atualiza o endereço no site do GitHub Pages)
#   ./iniciar.sh --publico --nova-chave   -> troca a chave (links antigos param de funcionar)
#   ./iniciar.sh --atalho        -> cria atalho no menu de aplicativos
#   ./iniciar.sh --parear-bot    -> 1ª vez do bot: mostra o QR code para ligar o número do bot
#   ./iniciar.sh --bot           -> liga também o bot de figurinhas com som (junto com --publico ou não)
#   Opções extras vão para o servidor.py, ex.: ./iniciar.sh --publico --cookies firefox
set -e
cd "$(dirname "$(readlink -f "$0")")"
PASTA="$(pwd)"
PORTA=8787

MODO=local
NOVA_CHAVE=""
COM_BOT=""
EXTRAS=()
for a in "$@"; do
  case "$a" in
    --publico) MODO=publico ;;
    --nova-chave) NOVA_CHAVE=1 ;;
    --atalho) MODO=atalho ;;
    --bot) COM_BOT=1 ;;
    --parear-bot) MODO=parear ;;
    *) EXTRAS+=("$a") ;;
  esac
done

if [ "$MODO" = atalho ]; then
  mkdir -p ~/.local/share/applications
  for tipo in local publico; do
    if [ $tipo = local ]; then nome="Figurinha Maker"; arg=""; else nome="Figurinha Maker (público)"; arg=" --publico"; fi
    cat > ~/.local/share/applications/figurinha-maker-$tipo.desktop <<EOF
[Desktop Entry]
Type=Application
Name=$nome
Comment=Criar figurinhas para o WhatsApp
Exec=bash "$PASTA/iniciar.sh"$arg
Icon=applications-graphics
Terminal=true
Categories=Graphics;
EOF
  done
  echo "Atalhos criados: 'Figurinha Maker' e 'Figurinha Maker (público)' no menu de aplicativos."
  exit 0
fi

# ---------------------------------------------------------------- preparação
FALTA=()
command -v ffmpeg >/dev/null || FALTA+=(ffmpeg)
command -v curl >/dev/null || FALTA+=(curl)
python3 -c "import venv, ensurepip" 2>/dev/null || FALTA+=(python3-venv)
if [ ${#FALTA[@]} -gt 0 ]; then
  echo "Instalando: ${FALTA[*]} (pode pedir sua senha)"
  sudo apt update && sudo apt install -y "${FALTA[@]}"
fi

if [ ! -x .venv/bin/python ]; then
  echo "Preparando o ambiente (só na primeira vez)…"
  python3 -m venv .venv
  .venv/bin/pip install -q --upgrade pip
  .venv/bin/pip install -q requests "yt-dlp[default]" gallery-dl deno qrcode
  touch .venv/.atualizado
fi

# completa ambientes criados por versões antigas deste script
[ -x .venv/bin/deno ] || { echo "Instalando suporte ao YouTube (Deno)…"; .venv/bin/pip install -q -U "yt-dlp[default]" deno; }
.venv/bin/python -c "import qrcode" 2>/dev/null || .venv/bin/pip install -q qrcode

# atualiza yt-dlp/gallery-dl uma vez por semana (as redes mudam com frequência)
if [ -n "$(find .venv/.atualizado -mtime +6 2>/dev/null)" ]; then
  echo "Atualizando yt-dlp e gallery-dl…"
  .venv/bin/pip install -q -U "yt-dlp[default]" yt-dlp-ejs gallery-dl && touch .venv/.atualizado || true
fi

# ---------------------------------------------------------------- bot (opcional, não oficial)
NODE_OK=""
preparar_bot() {
  local maior
  maior="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || true)"
  if [ -z "$maior" ] || [ "$maior" -lt 20 ]; then
    # Node 20+ dentro do ambiente do projeto, sem mexer no sistema
    [ -x .venv/bin/node ] || { echo "Instalando Node.js no ambiente do projeto…"; .venv/bin/pip install -q nodejs-wheel; }
  fi
  export PATH="$PASTA/.venv/bin:$PATH"
  if [ ! -d bot/node_modules ] || [ bot/package.json -nt bot/node_modules ]; then
    echo "Instalando dependências do bot (só na primeira vez)…"
    (cd bot && npm install --omit=dev --no-audit --no-fund --loglevel=error) && touch bot/node_modules
  fi
  NODE_OK=1
}

BOT_PID=""
iniciar_bot() {
  [ -n "$COM_BOT" ] || return 0
  if [ ! -f bot/sessao/creds.json ]; then
    echo "! O bot ainda não foi pareado. Rode primeiro: ./iniciar.sh --parear-bot"
    return 0
  fi
  preparar_bot
  set -a; [ -f bot/config.env ] && . bot/config.env; set +a
  node bot/index.js > .bot.log 2>&1 &
  BOT_PID=$!
  echo "Bot iniciado (log em .bot.log)."
}

if [ "$MODO" = parear ]; then
  preparar_bot
  set -a; [ -f bot/config.env ] && . bot/config.env; set +a
  echo
  echo "ATENÇÃO: o bot usa um cliente NÃO oficial do WhatsApp; o número pode ser banido."
  echo "Use um chip secundário. Quando aparecer '✓ Bot conectado', aperte Ctrl+C."
  echo
  exec node bot/index.js
fi

RODANDO=""
curl -s -o /dev/null "http://localhost:$PORTA/api/status" 2>/dev/null && RODANDO=1

# ---------------------------------------------------------------- modo local
if [ "$MODO" = local ]; then
  if [ -n "$RODANDO" ]; then
    xdg-open "http://localhost:$PORTA" >/dev/null 2>&1 &
    echo "O servidor já estava rodando. Abri o navegador."
    exit 0
  fi
  iniciar_bot
  ( sleep 1.5; xdg-open "http://localhost:$PORTA" >/dev/null 2>&1 ) &
  if [ -z "$BOT_PID" ]; then
    exec .venv/bin/python servidor.py --porta "$PORTA" "${EXTRAS[@]}"
  fi
  trap 'kill "$BOT_PID" 2>/dev/null || true' EXIT INT TERM
  .venv/bin/python servidor.py --porta "$PORTA" "${EXTRAS[@]}" || true
  exit 0
fi

# ---------------------------------------------------------------- modo público
if [ -n "$RODANDO" ]; then
  echo "Já existe um servidor rodando na porta $PORTA. Feche-o (Ctrl+C na janela dele) e rode de novo."
  exit 1
fi

# cloudflared: cria o túnel HTTPS gratuito (sem conta) até o seu computador
CF="$(command -v cloudflared || echo .venv/bin/cloudflared)"
if [ ! -x "$CF" ]; then
  case "$(uname -m)" in
    x86_64) ARQ=amd64 ;; aarch64|arm64) ARQ=arm64 ;; armv7l|armhf) ARQ=arm ;; *) ARQ=386 ;;
  esac
  echo "Baixando cloudflared (só na primeira vez)…"
  curl -fsSL -o .venv/bin/cloudflared \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARQ"
  chmod +x .venv/bin/cloudflared
  CF=.venv/bin/cloudflared
fi

# chave de acesso: fica salva em .chave (não vai para o GitHub)
if [ ! -s .chave ] || [ -n "$NOVA_CHAVE" ]; then
  .venv/bin/python -c "import secrets; print(secrets.token_urlsafe(9))" > .chave
  chmod 600 .chave
  [ -n "$NOVA_CHAVE" ] && echo "Chave nova criada. Os links antigos deixam de funcionar."
fi
CHAVE="$(cat .chave)"

# endereço do GitHub Pages, deduzido do repositório (se houver)
PAGES=""
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  REMOTO="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$REMOTO" =~ github\.com[:/]([^/]+)/([^/]+)$ ]]; then
    USUARIO="${BASH_REMATCH[1],,}"
    REPO="${BASH_REMATCH[2]%.git}"
    if [ "${REPO,,}" = "$USUARIO.github.io" ]; then PAGES="https://$USUARIO.github.io/"
    else PAGES="https://$USUARIO.github.io/$REPO/"; fi
  fi
fi

publicar_config() {  # $1 = endereço do servidor ("" = desligado)
  [ -n "$PAGES" ] || return 0
  printf '{"servidor": "%s", "atualizado": "%s"}\n' "$1" "$(date -Iseconds)" > config.json
  git add config.json
  git commit -q -m "Servidor: ${1:-desligado}" config.json >/dev/null 2>&1 || true
  if timeout 30 git push -q >/dev/null 2>&1; then
    echo "  ✓ endereço atualizado no GitHub Pages (leva ~1 min para aparecer)"
  else
    echo "  ! não consegui enviar ao GitHub (veja o README: login do git). Use o link direto do túnel."
  fi
}

SRV_PID=""; TUN_PID=""
encerrar() {
  trap - EXIT INT TERM
  echo; echo "Encerrando…"
  [ -n "$TUN_PID" ] && kill "$TUN_PID" 2>/dev/null || true
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null || true
  [ -n "$BOT_PID" ] && kill "$BOT_PID" 2>/dev/null || true
  publicar_config ""
  exit 0
}
trap encerrar EXIT INT TERM

iniciar_bot
.venv/bin/python servidor.py --porta "$PORTA" --token "$CHAVE" "${EXTRAS[@]}" &
SRV_PID=$!

echo "Abrindo o túnel…"
: > .tunel.log
"$CF" tunnel --no-autoupdate --url "http://localhost:$PORTA" > .tunel.log 2>&1 &
TUN_PID=$!

TUNEL=""
for _ in $(seq 1 40); do
  TUNEL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' .tunel.log | head -1 || true)"
  [ -n "$TUNEL" ] && break
  sleep 1
done
if [ -z "$TUNEL" ]; then
  echo "Não consegui abrir o túnel. Detalhes em .tunel.log"
  exit 1
fi

publicar_config "$TUNEL"

LINK_DIRETO="$TUNEL/?k=$CHAVE"
echo
echo "════════════════════════════════════════════════════════════"
if [ -n "$PAGES" ]; then
  LINK="${PAGES}?k=$CHAVE"
  echo " Link para você e seus amigos (sempre o mesmo):"
  echo "   $LINK"
  echo
  echo " Link direto (muda a cada vez que você liga):"
  echo "   $LINK_DIRETO"
else
  LINK="$LINK_DIRETO"
  echo " Link para você e seus amigos (muda a cada vez que você liga):"
  echo "   $LINK"
fi
echo "════════════════════════════════════════════════════════════"
.venv/bin/python -c "import qrcode,sys; q=qrcode.QRCode(border=1); q.add_data(sys.argv[1]); q.print_ascii(invert=True)" "$LINK" 2>/dev/null || true
echo " Deixe esta janela aberta. Ctrl+C desliga (o site passa a mostrar 'servidor desligado')."
echo

( sleep 1; xdg-open "http://localhost:$PORTA/?k=$CHAVE" >/dev/null 2>&1 ) &
wait "$SRV_PID"
