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
