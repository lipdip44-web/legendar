# Legendar

Legendas automáticas e animadas para vídeos verticais (Reels, TikTok, Shorts), com a função de **copiar o estilo de legenda de qualquer vídeo**. 100% grátis: nenhuma IA paga, hospedagem grátis na Vercel.

## Como funciona

| Parte | Tecnologia | Custo |
|---|---|---|
| Transcrição palavra a palavra | Whisper Large v3 Turbo no plano gratuito do **Groq** | Grátis, sem cartão |
| Alternativa privada / sem internet | Whisper a correr **no navegador** (transformers.js, WebGPU) | Grátis |
| Copiar estilo: localizar a legenda, ler o texto e ver que palavras estão noutra fonte | Modelo de visão gratuito do Groq (uma só imagem por pedido, cabe no limite grátis) **ou**, sem IA, deteção local (top-hat + OCR Tesseract no navegador + transcrição do áudio do vídeo de referência) | Grátis |
| Escolher as palavras-chave (fonte de destaque) | Modelo de texto gratuito do Groq (gpt-oss) + heurística local | Grátis |
| Copiar estilo: cores exatas, as duas fontes, tamanhos, alinhamento, contorno, animação | Análise de píxeis no navegador (código próprio: letra a letra) | Grátis |
| Pré-visualização e vídeo final | Canvas + WebCodecs (Mediabunny), H.264 com aceleração por hardware | Grátis |
| Hospedagem | Vercel (site estático + 3 funções pequenas) | Grátis |

O vídeo **nunca é enviado** para nenhum servidor. Só o áudio comprimido (Opus, ~4 KB por segundo) vai para a transcrição e, ao copiar um estilo, 3 imagens pequenas. A chave do Groq fica só no servidor.

Se a chave não estiver configurada, ou se o limite gratuito acabar, o site passa automaticamente para o motor local. Na cópia de estilo, usa a deteção local (sem IA) automaticamente; só se não encontrar nada pede para desenhares uma caixa à volta da legenda — sem escrever o texto.

## Publicar na Vercel (10 minutos)

1. **Chave grátis do Groq:** cria conta em https://console.groq.com e gera uma chave em *API Keys*.
2. **Envia este projeto para o GitHub** (repositório novo, privado ou público).
3. Em https://vercel.com → *Add New… → Project* → importa o repositório. A Vercel deteta o Vite sozinha.
4. Em *Environment Variables* adiciona `GROQ_API_KEY` com a tua chave.
5. (Recomendado, grátis) Cria uma chave do Google Gemini em [aistudio.google.com/apikey](https://aistudio.google.com/apikey) e adiciona `GEMINI_API_KEY`. É o que torna o "Copiar estilo" inteligente: a IA vê o vídeo (texto exato, fontes, animação). Depois de adicionar a variável, faz *Redeploy*.
5. Clica em *Deploy*. Pronto.

Sem GitHub, também podes usar a linha de comandos: `npm i -g vercel`, depois `vercel` na pasta do projeto e `vercel env add GROQ_API_KEY`.

## Correr no teu computador

```bash
npm install
GROQ_API_KEY=a_tua_chave npm run dev      # Windows (PowerShell): $env:GROQ_API_KEY="..."; npm run dev
```

Abre http://localhost:5173. As funções de `/api` correm no próprio servidor de desenvolvimento.

## Destaques

- **Duas fontes por legenda**: texto normal + palavras-chave numa fonte de destaque (ex.: serifada itálica grande), como nos reels "editoriais". O estilo **Editorial** já vem pronto.
- **Arrastar a legenda no vídeo** com o rato/touchpad: linhas de centro que encaixam, zonas seguras do Reels/TikTok.
- **Animações** de bloco (pop, salto, subir, fade) e de palavra (fade com desfoque, subir, pop); passa o rato sobre um estilo para as ver.
- **Timeline** com miniaturas e blocos, **desfazer/refazer** (Ctrl+Z / Ctrl+Shift+Z), dividir blocos e marcar palavras-chave.

## Navegadores

- **Chrome ou Edge (recomendado)**: tudo funciona, incluindo o motor local com WebGPU.
- **Safari 17+**: funciona; o motor local é mais lento.
- **Firefox**: a exportação de vídeo depende do suporte H.264 do sistema.

## Copiar estilo: como identifica a fonte

1. **Deteção local** (top-hat + OCR Tesseract no navegador): caixas exatas de cada letra e palavra.
2. **Google Gemini** (opcional, grátis): vê um excerto de 15 s do vídeo e recortes nítidos → texto exato, fontes prováveis, cores, animação. Se um modelo não existir ou a quota acabar, tenta o seguinte (`GEMINI_MODELS`).
3. **Reconhecedor neuronal** [storia-ai/font-classify](https://github.com/storia-ai/font-classify) (~3500 variantes do Google Fonts, ONNX no navegador, ~64 MB descarregados uma vez e guardados em cache).
4. **Comparação letra a letra** com as candidatas e, se preciso, com até ~1200 fontes da mesma categoria, de quatro bibliotecas grátis (todas carregadas a pedido):
   - **Google Fonts** — `public/gfonts.json`, ~1850 famílias (fonts.gstatic.com);
   - **Fontsource "other"** — `public/xfonts.json`, ~250 fontes livres que não estão no Google (Geist Sans, Metropolis, Glacial Indifference, Open Sauce, Norwester, Chunk Five…), servidas por cdn.jsdelivr.net;
   - **Fontshare** (Indian Type Foundry) — ~100 famílias grátis para uso comercial (Satoshi, General Sans, Clash Display, Cabinet Grotesk, Switzer…); a lista vem de `/api/fontshare` (em cache um dia) e as fontes do CDN do Fontshare;
   - **Fontes do aparelho** — Impact, Futura, Avenir, Helvetica, Arial, Georgia… só aparecem se estiverem instaladas (não podem ser descarregadas legalmente).
   Fontes pagas conhecidas (Proxima Nova, Gilroy, Gotham, The Bold Font…) são trocadas por candidatas livres parecidas, mas é a comparação que decide.
5. **Fonte criada a partir do vídeo**: se nenhuma fonte for igual (nem a do texto nem a das palavras-chave), as letras do vídeo são recortadas, vetorizadas e guardadas como fonte OpenType no navegador (as letras que não apareceram vêm da fonte mais parecida).

Para atualizar os catálogos: Google Fonts — `npm pack google-font-metadata`, extrair e correr `node scripts/build-gfonts.mjs <pasta>/data/google-fonts-v1.json`; Fontsource — `node scripts/build-xfonts.mjs` (usa a API do Fontsource; com `--offline` usa a lista guardada em `scripts/data`). O Fontshare atualiza-se sozinho.

## Limites do plano gratuito do Groq

Os limites mudam com o tempo; vê os atuais em https://console.groq.com/settings/limits. Para vídeos curtos, chegam para dezenas a centenas de vídeos por dia. Quando o limite é atingido, o site oferece o motor local.

## Estrutura

```
api/                  Funções serverless (Groq): health, transcribe, vision, emphasis
src/lib/captions/     Motor de legendas: layout, renderização, estilos, fontes, SRT
src/lib/style/        Cópia de estilo: cores (k-means), máscaras, identificação de fonte, animação
src/lib/transcribe/   Transcrição na nuvem e local, alinhamento de pontuação
src/lib/media/        Leitura, áudio e exportação de vídeo (WebCodecs)
src/workers/          Whisper local (Web Worker)
src/screens/          Início, editor, copiar estilo, exportação, definições
```

As 31 fontes (Inter Tight, Montserrat, Poppins, Anton, Instrument Serif, Playfair Display, etc., com itálicos) são servidas pelo próprio site (`npm run fonts` copia-as de `@fontsource`). Para adicionar uma fonte: instala `@fontsource/nome` e acrescenta-a a `src/lib/captions/fontCatalog.ts`. Entra logo também na identificação automática.
