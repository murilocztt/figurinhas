# Figurinha Maker

Transforma imagens, GIFs e vídeos (arquivo, link direto ou link de rede social) em GIF 512×512 para virar figurinha no WhatsApp.

- **Site** (`index.html`, `style.css`, `app.js`): fica no GitHub Pages e faz toda a conversão no navegador.
- **Servidor** (`servidor.py`): roda no seu computador e busca a mídia de links do YouTube, Instagram, TikTok, X etc.
- **Túnel** (`./iniciar.sh --publico`): deixa o servidor acessível para você e seus amigos pela internet, com chave de acesso.
- **Som** (`som.js` + servidor): figurinhas com som, biblioteca de sons (MyInstants + pasta `sons/`) e bot opcional.

Arquivos e links diretos funcionam sempre. Links de redes sociais só funcionam enquanto o servidor estiver ligado.

---

## 1. Publicar o site no GitHub Pages (uma vez só)

1. Crie uma conta em <https://github.com> (se ainda não tiver).
2. Crie um repositório **público** chamado, por exemplo, `figurinhas`
   (botão **New**; não marque "Add a README").
3. Instale o Git e o GitHub CLI e faça login:
   ```bash
   sudo apt install git gh
   gh auth login          # escolha GitHub.com → HTTPS → Login with a web browser
   git config --global user.name  "Seu Nome"
   git config --global user.email "seu-email@exemplo.com"
   ```
4. Na pasta do projeto, envie os arquivos (troque `SEU_USUARIO`):
   ```bash
   cd ~/Documentos/figurinha-maker
   git init -b main
   git add .
   git commit -m "Figurinha Maker"
   git remote add origin https://github.com/SEU_USUARIO/figurinhas.git
   git push -u origin main
   ```
5. No GitHub, abra o repositório → **Settings** → **Pages** →
   em *Build and deployment* escolha **Deploy from a branch**, branch **main**, pasta **/ (root)** → **Save**.
6. Em 1–2 minutos o site estará em `https://SEU_USUARIO.github.io/figurinhas/`.

> O `.gitignore` já impede que `.venv`, a chave (`.chave`) e o log do túnel vão para o GitHub.

## 2. Ligar o servidor para você e seus amigos

```bash
./iniciar.sh --publico
```

O script:
- inicia o servidor e abre um túnel HTTPS gratuito da Cloudflare até o seu computador;
- atualiza o `config.json` no GitHub com o endereço novo do túnel (o site lê esse arquivo);
- mostra o **link para compartilhar** (e um QR code), no formato
  `https://SEU_USUARIO.github.io/figurinhas/?k=CHAVE`.

Esse link é sempre o mesmo, então mande uma vez para os amigos. Cada vez que você liga, o site
descobre sozinho o novo endereço do túnel (pode levar 1–2 minutos para o GitHub Pages atualizar;
enquanto isso, o "link direto" mostrado no terminal já funciona).

Deixe a janela aberta. **Ctrl+C** desliga tudo, e o site passa a mostrar "servidor desligado".

Opções:
- `./iniciar.sh --publico --cookies firefox`: usa seu login do navegador (Instagram/Facebook costumam exigir).
- `./iniciar.sh --publico --nova-chave`: troca a chave. Os links antigos param de funcionar.
- `./iniciar.sh`: modo só local, em `http://localhost:8787`, sem túnel.
- `./iniciar.sh --atalho`: cria atalhos no menu de aplicativos para os dois modos.

## 3. Editor e figurinhas com som

A prévia à esquerda mostra a figurinha animada ao vivo, exatamente como vai sair. Dá para ver em fundo
transparente, numa conversa ou no escuro, e o botão ▶ toca a prévia junto com o som. Arraste na prévia
para mover a imagem (a roda do mouse dá zoom) ou o texto.

Abas do editor:

- **Som**: bibliotecas prontas, em pads para ouvir e usar com um toque:
  *Em alta*, categorias do MyInstants (Memes, Reações, Áudios de zap, TikTok, Games, TV, Futebol…), busca,
  **Efeitos de bolso** (boom, boing, buzina, ba-dum-tss… gerados no próprio navegador, funcionam sem
  servidor), **★ Favoritos** e **Da sua pasta** (arquivos da pasta `sons/` do servidor). Também: som do
  vídeo, arquivo, link (MyInstants, YouTube, TikTok…) ou gravar a voz. Escolha a parte do som arrastando
  a janela sobre a forma de onda.
- **Tempo**: trecho do vídeo numa linha do tempo com miniaturas, velocidade (0,5× a 2×), direção
  (para frente, de trás pra frente, bumerangue) e quadros por segundo.
- **Movimento**: desespero, coração, balanço, pulo, gelatina, giro, zoom dramático, sai correndo,
  flutuando; intensidade; e até 2 efeitos por cima (suor, choro, corações, brilho, confuso, raiva, fogo, sono).
- **Texto**: frases prontas, estilos meme, adesivo e etiqueta, cores e animação (pulsando, tremendo,
  palavra por palavra).
- **Visual**: tirar o fundo da foto (IA no navegador; baixa ~40 MB na primeira vez), contorno de adesivo,
  sombra, filtros (P&B, fritado, quente, frio, neon), enquadramento, zoom, fundo e tamanho.

Com som, a figurinha animada fica com até 5 s; numa imagem parada, ela dura o tempo do som (até 10 s).
Vídeos podem ter no máximo 10 minutos (e arquivos até 300 MB): o servidor confere a duração antes de
baixar, para não ficar sobrecarregado. Links de redes sociais vêm com o áudio original, em até 480p.
Depois de gerar:

- **MP4 com som**: para criar a figurinha no editor oficial do WhatsApp
  (figurinhas → **Criar** → escolher o vídeo → ícone de som → manter o áudio original).
  Com o servidor ligado, ele monta o MP4; desligado, o próprio navegador grava o vídeo (Chrome/Edge).
- **par .webp + .ogg** (precisa do servidor): o formato usado por apps e extensões de figurinha com som;
- **envio pelo bot** (se estiver ligado, veja abaixo).

As últimas 24 figurinhas ficam guardadas no navegador, em **Suas figurinhas**.
Os sons do MyInstants são buscados na hora e não ficam guardados no GitHub; a pasta `sons/` também não vai
para o GitHub.

## 4. Bot que envia a figurinha com som pronta (opcional, não oficial)

> ⚠️ O bot usa um cliente **não oficial** do WhatsApp (Baileys + `wa-sound-sticker`). Isso viola os
> termos do WhatsApp e o número pode ser **banido**. Use um **chip secundário**, nunca o seu número principal.

1. Pareie o número do bot (uma vez só):
   ```bash
   ./iniciar.sh --parear-bot
   ```
   Escaneie o QR code com o celular **do bot**: WhatsApp → Configurações → Aparelhos conectados →
   Conectar aparelho. Quando aparecer "✓ Bot conectado", aperte Ctrl+C.
2. (Recomendado) Limite para quem o bot pode enviar:
   ```bash
   cp bot/config.env.exemplo bot/config.env
   nano bot/config.env        # NUMEROS_PERMITIDOS=55DDDNUMERO,55DDDNUMERO
   ```
3. Ligue junto com o servidor:
   ```bash
   ./iniciar.sh --publico --bot
   ```
4. No site, depois de gerar a figurinha com som, digite o seu número e toque em **Enviar pelo bot**.
   A figurinha chega na conversa com o bot; aí é só favoritar ou encaminhar.

O Node.js é instalado sozinho dentro do projeto se o do sistema for antigo. Para desparear, apague `bot/sessao/`.

## Como funciona a chave

- Quem não tem a chave não consegue usar o seu servidor, mesmo sabendo o endereço do túnel.
- O link `?k=CHAVE` salva a chave no navegador da pessoa e some da barra de endereço.
- O indicador no topo do site (⚙) mostra se o servidor está conectado e permite configurar manualmente.

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| "não consegui enviar ao GitHub" | Rode `gh auth login` de novo e confira `git push` manualmente. |
| Site diz "servidor desligado", mas está ligado | Espere 1–2 min (atualização do Pages) ou use o link direto do terminal. |
| "Chave de acesso inválida" | A chave foi trocada; mande o link novo. |
| YouTube/Instagram falham | Atualize: `.venv/bin/pip install -U "yt-dlp[default]" gallery-dl` e use `--cookies firefox`. |
| Só veio a imagem de capa | Mesmo caso acima: o yt-dlp não conseguiu o vídeo. |
| Busca do MyInstants falha | O site do MyInstants pode ter mudado ou estar fora do ar; use a pasta `sons/` ou um arquivo. |
| Não aparece o ícone de som no editor do WhatsApp | O recurso ainda está sendo liberado aos poucos; atualize o app. Ou use o bot. |
| Bot "desconectado" | Veja `.bot.log`. Se a sessão caiu, apague `bot/sessao/` e rode `--parear-bot` de novo. |
