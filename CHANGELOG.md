# Changelog

Todas as mudanças notáveis do **R34Sync Premium** serão documentadas neste arquivo.

## [1.2.0] - 2026-12-22

### Adicionado
- Nova aba **Comics (Link)** na interface web para download por link, sem alterar o funcionamento das abas existentes (**Baixar Agora**, **Agendamentos** e **Gerenciador**).
- Suporte nativo em Node.js (`providers/madara.js` com `cheerio`) para os sites **allporncomic.com** e **novelcrow.com**.
- Detecção automática de tipo de URL: link de **artista** (baixa todos os álbuns paginados), link de **álbum** (baixa todos os capítulos) e link de **capítulo** único.
- Nova rota autenticada `POST /api/comics/download` integrada ao progresso em tempo real (SSE `/api/progress/:taskId`) e cancelamento (`/api/cancel/:taskId`).
- Fallback automático AJAX padrão do tema Madara (`/ajax/chapters/` e `admin-ajax.php`) para carregamento dinâmico de capítulos.
- Anti-redundância por página já baixada, gravação atômica (`.part`), validação de `Content-Type` (proteção contra páginas HTML salvas como imagem) e detecção limpa de bloqueios Cloudflare/anti-bot.
- Whitelist estrita de domínios (prevenção de SSRF) e sanitização segura de pastas/subpastas.

### Alterado
- `GET /api/folders` atualizado para contagem de arquivos e cálculo de tamanho (MB) **recursivos** em subpastas de álbuns/capítulos (ignorando arquivos temporários `.part`), mantendo compatibilidade total com pastas do Rule34 e geração de ZIP.
- Layout das abas ajustado (`flex-wrap` e espaçamento) para acomodar 4 abas com responsividade.

### Corrigido
- Reset adequado do botão **Cancelar Download** e da cor da barra de progresso ao iniciar um novo download após cancelamento ou erro.

### Segurança
- Atualização de dependências com vulnerabilidades conhecidas via `npm audit fix`.
- Geração e persistência automática de `JWT_SECRET` aleatório em `DATA_DIR/.jwt_secret` quando não definido no `.env`.
- Rate limiting no endpoint `/api/auth/login`, cabeçalhos de segurança HTTP e remoção de CORS permissivo por padrão (`CORS_ORIGIN` opcional).
- Limites de tamanho (`maxContentLength`), `timeout` e bloqueio de hosts privados/loopback nos downloads de mídia.

## [1.1.0]

### Alterado
- Atualização de segurança e confiabilidade.

## [1.0.0]

### Adicionado
- Versão inicial com suporte ao Rule34.xxx, painel web, agendamentos (cron), gerenciador ZIP e Docker.
