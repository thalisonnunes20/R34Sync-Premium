[English](README.md) | **Português (Brasil)**

# R34Sync Premium

> **Navegação Rápida**
> [Visão Geral](#visão-geral) · [Principais Funcionalidades](#principais-funcionalidades) · [Arquitetura de Segurança](#arquitetura-de-segurança) · [Implantação com Docker e Portainer](#implantação-com-docker-e-portainer) · [Variáveis de Ambiente](#variáveis-de-ambiente) · [Instalação Nativa](#instalação-nativa) · [Uso e Fluxo de Trabalho](#uso-e-fluxo-de-trabalho) · [Changelog e Stack Técnica](#changelog-e-stack-técnica)

---

## Sumário

1. [Visão Geral](#visão-geral)
2. [Principais Funcionalidades](#principais-funcionalidades)
3. [Arquitetura de Segurança](#arquitetura-de-segurança)
4. [Implantação com Docker e Portainer](#implantação-com-docker-e-portainer)
5. [Variáveis de Ambiente](#variáveis-de-ambiente)
6. [Instalação Nativa](#instalação-nativa)
7. [Uso e Fluxo de Trabalho](#uso-e-fluxo-de-trabalho)
8. [Changelog e Stack Técnica](#changelog-e-stack-técnica)

---

## Visão Geral

O R34Sync Premium é um arquivador web de mídia auto-hospedado e daemon em segundo plano para realizar backups do **Rule34.xxx** e de sites de quadrinhos baseados no tema Madara (**allporncomic.com** e **novelcrow.com**).

Ele roda integralmente no seu próprio computador, servidor ou container, sem telemetria externa, oferecendo painel web escuro com autenticação em SQLite, progresso em tempo real via Server-Sent Events (SSE), monitoramento diário agendado e exportação direta em ZIP via stream.

---

## Principais Funcionalidades

### Downloads Instantâneos do Rule34 (Aba `Baixar Agora`)

- **Buscas por Tag e Artista:** Baixe posts de qualquer combinação de tags do Rule34 ou de um criador específico (`user:<nome>`).
- **Paginação Estendida:** Percorre automaticamente as páginas da API para contornar o limite padrão de 1.000 posts.
- **Anti-Redundância:** Verifica os arquivos já salvos localmente e ignora mídias baixadas anteriormente.
- **Progresso em Tempo Real e Cancelamento:** Barra de progresso via SSE, contadores, cancelamento imediato e opção de apagar arquivos parciais.
- **Acesso Autenticado à API:** Suporta `RULE34_USER_ID` e `RULE34_API_KEY` via variáveis de ambiente para evitar limites agressivos de requisição.

### Comics por Link (Aba `Comics (Link)`)

- **Extrator Nativo em Node.js:** Construído em `providers/madara.js` com `cheerio` — sem necessidade de Python, `gallery-dl` ou binários externos.
- **Sites Suportados:** `allporncomic.com` e `novelcrow.com`.
- **Classificação Automática de Link:** Cole um único link e o servidor identifica automaticamente:
  - **Link de Artista** (`/porncomicartist/<slug>/` ou `/comic-artist/<slug>/`): percorre toda a paginação e baixa todos os álbuns e capítulos.
  - **Link de Álbum** (`/porncomic/<slug>/` ou `/comic/<slug>/`): baixa todos os capítulos daquele álbum.
  - **Link de Capítulo** (`/porncomic/<album>/<chapter>/` ou `/comic/<album>/<chapter>/`): baixa apenas aquele capítulo específico.
- **Fallback AJAX do Tema Madara:** Aciona automaticamente `/ajax/chapters/` e `wp-admin/admin-ajax.php` quando a lista de capítulos é carregada dinamicamente.
- **Tratamento Seguro de Mídia:** Gravação atômica (`.part` renomeado ao concluir), validação de `Content-Type` (impede salvar páginas HTML de erro como imagem), anti-redundância por página e detecção limpa de bloqueios Cloudflare/anti-bot (`HTTP 403/429/503` ou páginas de desafio reportados claramente, sem tentativa de burlar proteções).

### Agendamentos Automáticos (Aba `Agendamentos`)

- **Monitoramento Diário:** Cadastre tags ou artistas do Rule34 para verificação automática diária via `node-cron`.
- **Horário Configurável:** Defina o horário (`HH:MM`) via `CRON_TIME` ou diretamente na aba Gerenciador.
- **Sincronização Econômica:** Baixa apenas mídias inéditas que ainda não existem no disco.

### Gerenciador de Armazenamento Local (Aba `Gerenciador`)

- **Estatísticas Recursivas de Pastas:** Calcula a quantidade real de arquivos e o tamanho total (MB) recursivamente em subpastas de álbuns e capítulos, ignorando arquivos temporários `.part`.
- **Exportação ZIP via Stream:** Compacta qualquer pasta sob demanda com `archiver` sem ocupar espaço extra em disco.
- **Limpeza e Configurações:** Exclua pastas baixadas e ajuste diretório/horário diretamente pelo painel web.

---

## Arquitetura de Segurança

- **Autenticação:** Criação obrigatória de administrador no primeiro acesso, senhas com hash `bcryptjs` e sessões JWT de 7 dias.
- **Chave JWT Automática:** Se `JWT_SECRET` não estiver definida no `.env`, o servidor gera automaticamente uma chave aleatória de 32 bytes (`crypto.randomBytes(32)`) e a salva em `DATA_DIR/.jwt_secret` com permissão `0600`.
- **Proteção contra Força Bruta no Login:** Rate limiter em memória em `POST /api/auth/login` permitindo até 10 falhas por IP em 15 minutos antes de responder HTTP `429`.
- **Cabeçalhos HTTP e CORS Restrito:** Desativa `x-powered-by`, aplica `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` e `Referrer-Policy: no-referrer`, e mantém CORS permissivo desativado por padrão (opcional via `CORS_ORIGIN`).
- **Proteção contra SSRF e Path Traversal:** Whitelist estrita de domínios para páginas de comics, bloqueio de IPs privados/loopback/link-local no download de imagens (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fe80::/10`, `fc00::/7` e `::ffff:` mapeado para IPv4), sanitização estrita de caminhos em `getSafeFolderPath`, `timeout` e limites `maxContentLength`.
- **Segurança no Frontend e Logs:** Escape de HTML (`escapeHtml`) contra DOM-XSS e mascaramento automático de `api_key` nos logs de debug.

---

## Implantação com Docker e Portainer

O método recomendado é Docker Compose utilizando a imagem oficial publicada no GitHub Container Registry (`ghcr.io/thalisonnunes20/r34sync-premium:main`).

### Docker Compose Padrão (Volume Único)

Indicado quando os dados da aplicação e os downloads ficam no mesmo disco:

```yaml
services:
  r34sync:
    image: ghcr.io/thalisonnunes20/r34sync-premium:main
    container_name: r34sync_app
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - TZ=America/Sao_Paulo
      - PORT=3000
      - DATA_DIR=/app/data
      - CRON_TIME=03:00
      - RULE34_USER_ID=
      - RULE34_API_KEY=
      - JWT_SECRET=
    volumes:
      - ./r34_data:/app/data
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
```

### Stack com Armazenamento Separado (SSD para Dados/Logs + HD Separado para Downloads)

Indicado para manter os arquivos pequenos da aplicação (`database.sqlite`, `config.json`, `.jwt_secret`) e logs limitados no **SSD**, enquanto todos os downloads pesados (Rule34 e álbuns de comics) vão para um **HD separado**:

```yaml
services:
  r34sync:
    image: ghcr.io/thalisonnunes20/r34sync-premium:main
    container_name: r34sync_app
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - TZ=America/Sao_Paulo
      - PORT=3000
      - DATA_DIR=/app/data
      - DOWNLOAD_DIR=/app/downloads
      - CRON_TIME=03:00
      - RULE34_USER_ID=SEU_RULE34_USER_ID
      - RULE34_API_KEY=SUA_RULE34_API_KEY
      - JWT_SECRET=DEFINA_UMA_CHAVE_ALEATORIA_FORTE
    volumes:
      # EDITE ESTA LINHA -> Caminho no SSD (banco database.sqlite, config.json e .jwt_secret)
      - /opt/r34sync/data:/app/data
      # EDITE ESTA LINHA -> Caminho no HD separado (todos os downloads de Rule34 e Comics)
      - /mnt/hd/r34sync/downloads:/app/downloads
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
```

#### Onde Editar os Caminhos

Altere apenas o lado esquerdo dos dois-pontos (`CAMINHO_NO_HOST:CAMINHO_NO_CONTAINER`). Mantenha `/app/data` e `/app/downloads` no lado direito exatamente como estão.

| Sistema Operacional | Caminho no SSD (`DATA_DIR`) | Caminho no HD Separado (`DOWNLOAD_DIR`) |
| :--- | :--- | :--- |
| Linux / Debian / Ubuntu | `/opt/r34sync/data:/app/data` | `/mnt/hd/r34sync/downloads:/app/downloads` |
| Windows (Docker Desktop) | `C:/r34sync/data:/app/data` | `D:/r34sync/downloads:/app/downloads` |

> **Importante:** No painel web (**Gerenciador -> Configurações -> Local de Download**), deixe o campo **em branco**. Se um caminho for salvo em `config.json`, ele terá prioridade sobre a variável `DOWNLOAD_DIR=/app/downloads`.

#### Limite de Logs no SSD

O bloco `logging` (`json-file`, `max-size: "10m"`, `max-file: "3"`) limita os logs do container a no máximo **30 MB no total** (3 arquivos rotacionados de 10 MB), evitando crescimento infinito no SSD.

### Implantação no Portainer

1. Acesse o Portainer e vá em **Stacks -> Add stack**.
2. Defina o nome da stack (ex.: `r34sync`).
3. Cole uma das definições acima no **Web editor**.
4. Ajuste os caminhos dos volumes, `RULE34_USER_ID`, `RULE34_API_KEY` e `JWT_SECRET`.
5. Clique em **Deploy the stack**.
6. Acesse `http://<ip-do-servidor>:3000` e crie o usuário administrador no primeiro acesso.

### Atualizar o Container

```bash
docker compose pull
docker compose up -d
```

---

## Variáveis de Ambiente

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `PORT` | `3000` | Porta TCP onde o servidor Express escuta dentro do container ou host. |
| `DATA_DIR` | Raiz do projeto | Diretório onde ficam `database.sqlite`, `config.json`, `.jwt_secret` e a pasta padrão `downloads/`. |
| `DOWNLOAD_DIR` | `<DATA_DIR>/downloads` | Diretório personalizado para salvar mídias. Sobrescrito caso `downloadDir` seja preenchido no painel (`config.json`). |
| `RULE34_USER_ID` | *(vazio)* | User ID opcional da conta Rule34 para consultas autenticadas na API. |
| `RULE34_API_KEY` | *(vazio)* | API Key opcional do Rule34 usada em conjunto com `RULE34_USER_ID`. |
| `JWT_SECRET` | Auto-gerada | Chave secreta para assinatura dos tokens JWT. Se omitida, uma chave aleatória de 32 bytes em hex é salva em `DATA_DIR/.jwt_secret`. |
| `CRON_TIME` | `03:00` | Horário diário da rotina automática no formato 24h (`HH:MM`). |
| `CORS_ORIGIN` | *(desativado)* | Lista opcional de origens permitidas separadas por vírgula. Desativado por padrão para segurança de mesma origem. |
| `TZ` | `UTC` | Fuso horário do container (ex.: `America/Sao_Paulo`), garantindo agendamentos e logs no horário local. |

---

## Instalação Nativa

### Windows

1. Clone ou baixe o repositório.
2. Execute `install.bat` para instalar o Node.js e as dependências.
3. Copie `.env.example` para `.env` e preencha suas credenciais e configurações.
4. Execute `start.bat` e abra `http://localhost:3000`.

Para iniciar silenciosamente em segundo plano ao ligar o Windows:

1. Pressione `Win + R` e abra `shell:startup`.
2. Crie o arquivo `start_r34sync.vbs` na pasta de Inicialização:
   ```vbscript
   Set WshShell = CreateObject("WScript.Shell")
   WshShell.Run chr(34) & "C:\caminho\para\R34Sync-Premium\start.bat" & Chr(34), 0
   Set WshShell = Nothing
   ```

### Linux (Debian / Ubuntu)

1. Acesse a pasta do repositório.
2. Dê permissão de execução e rode o instalador:
   ```bash
   chmod +x install.sh start.sh
   ./install.sh
   ```
3. Copie `.env.example` para `.env` e configure suas variáveis.
4. Execute `./start.sh` ou registre um serviço `systemd`:
   ```ini
   [Unit]
   Description=R34Sync Premium Daemon
   After=network.target

   [Service]
   Type=simple
   User=seu_usuario
   WorkingDirectory=/caminho/para/R34Sync-Premium
   ExecStart=/usr/bin/node server.js
   Restart=on-failure

   [Install]
   WantedBy=multi-user.target
   ```

---

## Uso e Fluxo de Trabalho

### Abas da Interface

1. **Baixar Agora:** Downloads imediatos do Rule34 por artista (`user:<nome>`) ou expressão de tags.
2. **Comics (Link):** Cole qualquer link de artista, álbum ou capítulo de `allporncomic.com` ou `novelcrow.com`. O painel acompanha álbuns, total de arquivos e arquivos baixados via SSE.
3. **Agendamentos:** Adicione ou remova tags/artistas do Rule34 monitorados automaticamente todos os dias no horário definido em `CRON_TIME`.
4. **Gerenciador:** Veja contagem recursiva de arquivos e tamanho por pasta, exporte pastas em `.zip` via stream, apague pastas e ajuste `downloadDir` e `cronTime`.

### Estrutura de Pastas

- **Rule34:** `<DOWNLOAD_DIR>/<tag_sanitizada>/<post_id>_<nome_arquivo>`
- **Comics (link de artista):** `<DOWNLOAD_DIR>/<site>_<artista>/<album>/<capitulo>/001.jpg` (álbuns com capítulo único salvam diretamente em `<album>/001.jpg`)
- **Comics (link de álbum):** `<DOWNLOAD_DIR>/<site>_<album>/<capitulo>/001.jpg` (ou `<site>_<album>/001.jpg` para capítulo único)
- **Comics (link de capítulo):** `<DOWNLOAD_DIR>/<site>_<album>/<capitulo>/001.jpg`

---

## Changelog e Stack Técnica

Consulte [CHANGELOG.md](CHANGELOG.md) para o histórico completo de versões e notas de lançamento.

| Camada | Tecnologias |
| :--- | :--- |
| Backend | Node.js, Express 5, Axios, Cheerio, Archiver, SQLite3, node-cron, bcryptjs, jsonwebtoken, dotenv |
| Frontend | HTML5, CSS3, JavaScript puro, Server-Sent Events (SSE) |
| Empacotamento | Docker, Docker Compose, GitHub Actions (`ghcr.io`) |
