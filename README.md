**English** | [Português (Brasil)](README.pt-BR.md)

# R34Sync Premium

> **Quick Navigation**
> [Overview](#overview) · [Key Features](#key-features) · [Security Architecture](#security-architecture) · [Deployment with Docker and Portainer](#deployment-with-docker-and-portainer) · [Environment Variables](#environment-variables) · [Native Installation](#native-installation) · [Usage and Workflow](#usage-and-workflow) · [Changelog and Tech Stack](#changelog-and-tech-stack)

---

## Table of Contents

1. [Overview](#overview)
2. [Key Features](#key-features)
3. [Security Architecture](#security-architecture)
4. [Deployment with Docker and Portainer](#deployment-with-docker-and-portainer)
5. [Environment Variables](#environment-variables)
6. [Native Installation](#native-installation)
7. [Usage and Workflow](#usage-and-workflow)
8. [Changelog and Tech Stack](#changelog-and-tech-stack)

---

## Overview

R34Sync Premium is a self-hosted web media archiver and background daemon for backing up content from **Rule34.xxx** and Madara-based comic platforms (**allporncomic.com** and **novelcrow.com**).

It runs entirely on your own machine, NAS, or container host with zero external telemetry, providing a dark web dashboard with SQLite-backed authentication, real-time Server-Sent Events (SSE) progress tracking, daily scheduled checks, and on-the-fly streaming ZIP exports.

---

## Key Features

### Rule34 Instant Downloads (`Download Now` Tab)

- **Tag and Artist Queries:** Download posts matching any Rule34 tag combination or specific creator (`user:<name>`).
- **Extended Pagination:** Automatically iterates through API pages to bypass the standard 1,000-post query limit.
- **Anti-Redundancy:** Checks existing local files before downloading and skips already archived media.
- **Real-Time Progress and Cancellation:** Live SSE progress bar, counters, immediate cancellation, and optional deletion of partial downloads.
- **Authenticated API Access:** Supports `RULE34_USER_ID` and `RULE34_API_KEY` via environment variables to avoid strict rate limits.

### Comics by Link (`Comics (Link)` Tab)

- **Native Node.js Extractor:** Powered by `providers/madara.js` and `cheerio` — no Python, `gallery-dl`, or external binaries required.
- **Supported Platforms:** `allporncomic.com` and `novelcrow.com`.
- **Automatic URL Classification:** Paste a single link and the server automatically detects:
  - **Artist URL** (`/porncomicartist/<slug>/` or `/comic-artist/<slug>/`): crawls all pagination pages and downloads every album and chapter.
  - **Album URL** (`/porncomic/<slug>/` or `/comic/<slug>/`): downloads all chapters belonging to that album.
  - **Chapter URL** (`/porncomic/<album>/<chapter>/` or `/comic/<album>/<chapter>/`): downloads only that specific chapter.
- **Madara AJAX Fallback:** Automatically falls back to `/ajax/chapters/` and `wp-admin/admin-ajax.php` when chapter lists are loaded dynamically.
- **Safe Media Handling:** Atomic writes (`.part` renamed on completion), `Content-Type` validation (prevents HTML error pages from being saved as images), per-page anti-redundancy skipping, and clean Cloudflare/anti-bot detection (`HTTP 403/429/503` or challenge pages reported without attempting to bypass them).

### Automated Schedules (`Schedules` Tab)

- **Daily Monitoring:** Register Rule34 tags or artists to be checked automatically once per day using `node-cron`.
- **Configurable Time:** Set the daily run time (`HH:MM`) via `CRON_TIME` or directly from the Manager tab.
- **Bandwidth-Friendly Sync:** Downloads only new media not yet present on disk.

### Local Storage Manager (`Manager` Tab)

- **Recursive Folder Statistics:** Computes real file counts and total size (MB) recursively across nested album and chapter directories while ignoring temporary `.part` files.
- **Streaming ZIP Export:** Compresses any archived folder on the fly using `archiver` without writing duplicate archive files to disk.
- **Folder Cleanup and Settings:** Delete archived folders and update runtime download/schedule settings directly from the web UI.

---

## Security Architecture

- **Authentication:** Mandatory first-run administrator account creation with `bcryptjs` password hashing and 7-day JWT sessions.
- **Automatic JWT Secret Generation:** If `JWT_SECRET` is omitted from `.env`, the server automatically generates a 32-byte random hex key (`crypto.randomBytes(32)`) and persists it to `DATA_DIR/.jwt_secret` with mode `0600`.
- **Login Brute-Force Protection:** In-memory rate limiter on `POST /api/auth/login` allowing up to 10 failed attempts per IP within 15 minutes before returning HTTP `429`.
- **HTTP Hardening and Restricted CORS:** Disables `x-powered-by`, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`, and disables permissive wildcard CORS by default (opt-in via `CORS_ORIGIN`).
- **SSRF and Path Traversal Protection:** Strict domain whitelist for comic pages, private/loopback/link-local IP blocking on image downloads (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fe80::/10`, `fc00::/7`, and `::ffff:` mapped IPv4), strict filename/folder sanitization in `getSafeFolderPath`, and request timeouts with `maxContentLength` limits.
- **Frontend Safety and Log Hygiene:** HTML escaping (`escapeHtml`) against DOM-XSS and automatic masking of `api_key` values in debug logs.

---

## Deployment with Docker and Portainer

The recommended deployment method is Docker Compose using the published image from GitHub Container Registry (`ghcr.io/thalisonnunes20/r34sync-premium:main`).

### Standard Docker Compose (Single Volume)

Use this configuration when application data and downloads share the same disk:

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

### Split Storage Stack (SSD for Data/Logs + Separate HDD for Downloads)

Use this configuration to keep small application files (`database.sqlite`, `config.json`, `.jwt_secret`) and bounded container logs on your fast **SSD**, while storing all large media downloads (Rule34 posts and comic albums) on a separate **HDD**:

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
      - RULE34_USER_ID=YOUR_RULE34_USER_ID
      - RULE34_API_KEY=YOUR_RULE34_API_KEY
      - JWT_SECRET=REPLACE_WITH_A_LONG_RANDOM_SECRET
    volumes:
      # EDIT THIS LINE -> SSD path (small files: database.sqlite, config.json, .jwt_secret)
      - /opt/r34sync/data:/app/data
      # EDIT THIS LINE -> Separate HDD path (all Rule34 and Comics downloads)
      - /mnt/hd/r34sync/downloads:/app/downloads
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
```

#### Where to Edit the Paths

Only the left side of the colon (`HOST_PATH:CONTAINER_PATH`) should be changed. Keep `/app/data` and `/app/downloads` on the right side unchanged.

| Operating System | SSD Path (`DATA_DIR`) | Separate HDD Path (`DOWNLOAD_DIR`) |
| :--- | :--- | :--- |
| Linux / Debian / Ubuntu | `/opt/r34sync/data:/app/data` | `/mnt/hd/r34sync/downloads:/app/downloads` |
| Windows (Docker Desktop) | `C:/r34sync/data:/app/data` | `D:/r34sync/downloads:/app/downloads` |

> **Important:** Inside the web panel (**Manager -> Settings -> Download Location**), leave the field **blank**. If a custom path is saved in `config.json`, it overrides the `DOWNLOAD_DIR=/app/downloads` environment variable.

#### Bounded Container Logs

The `logging` block (`json-file`, `max-size: "10m"`, `max-file: "3"`) caps Docker container logs at **30 MB total** (3 rotated files of 10 MB each), preventing unbounded log growth on the SSD.

### Deploying in Portainer

1. Open Portainer and navigate to **Stacks -> Add stack**.
2. Name the stack (for example, `r34sync`).
3. Paste one of the Compose definitions above into the **Web editor**.
4. Adjust the volume paths, `RULE34_USER_ID`, `RULE34_API_KEY`, and `JWT_SECRET`.
5. Click **Deploy the stack**.
6. Open `http://<server-ip>:3000` and create the administrator account on first launch.

### Updating the Container

```bash
docker compose pull
docker compose up -d
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | TCP port where the Express HTTP server listens inside the container or host. |
| `DATA_DIR` | Project root | Directory storing `database.sqlite`, `config.json`, `.jwt_secret`, and the default `downloads/` folder. |
| `DOWNLOAD_DIR` | `<DATA_DIR>/downloads` | Custom directory for archived media. Overridden if `downloadDir` is set in the Manager UI (`config.json`). |
| `RULE34_USER_ID` | *(empty)* | Optional Rule34 account User ID used for authenticated API queries. |
| `RULE34_API_KEY` | *(empty)* | Optional Rule34 API Key used alongside `RULE34_USER_ID`. |
| `JWT_SECRET` | Auto-generated | Secret key used to sign JWT tokens. If omitted, a random 32-byte hex secret is persisted to `DATA_DIR/.jwt_secret`. |
| `CRON_TIME` | `03:00` | Daily schedule execution time in `HH:MM` 24-hour format. |
| `CORS_ORIGIN` | *(disabled)* | Optional comma-separated list of allowed cross-origin URLs. Disabled by default for same-origin security. |
| `TZ` | `UTC` | Container time zone (for example, `America/Sao_Paulo`), ensuring cron schedules and logs match local time. |

---

## Native Installation

### Windows

1. Clone or download the repository.
2. Run `install.bat` to install Node.js and project dependencies.
3. Copy `.env.example` to `.env` and fill in your credentials and settings.
4. Run `start.bat` and open `http://localhost:3000`.

To start silently in the background on Windows login:

1. Press `Win + R`, run `shell:startup`.
2. Create `start_r34sync.vbs` inside the Startup folder:
   ```vbscript
   Set WshShell = CreateObject("WScript.Shell")
   WshShell.Run chr(34) & "C:\path\to\R34Sync-Premium\start.bat" & Chr(34), 0
   Set WshShell = Nothing
   ```

### Linux (Debian / Ubuntu)

1. Navigate to the repository directory.
2. Grant execution permission and run the installer:
   ```bash
   chmod +x install.sh start.sh
   ./install.sh
   ```
3. Copy `.env.example` to `.env` and configure your environment variables.
4. Run `./start.sh` or register a `systemd` service:
   ```ini
   [Unit]
   Description=R34Sync Premium Daemon
   After=network.target

   [Service]
   Type=simple
   User=your_user
   WorkingDirectory=/path/to/R34Sync-Premium
   ExecStart=/usr/bin/node server.js
   Restart=on-failure

   [Install]
   WantedBy=multi-user.target
   ```

---

## Usage and Workflow

### Interface Tabs

1. **Download Now:** Rule34 immediate downloads by artist (`user:<name>`) or tag expression.
2. **Comics (Link):** Paste any artist, album, or chapter URL from `allporncomic.com` or `novelcrow.com`. The progress card tracks albums, total files, and downloaded files via SSE.
3. **Schedules:** Add or remove Rule34 tags/artists monitored automatically every day at the configured `CRON_TIME`.
4. **Manager:** Inspect recursive file counts and sizes per folder, export folders as streaming `.zip` archives, delete folders, and adjust `downloadDir` and `cronTime`.

### Storage Layout

- **Rule34:** `<DOWNLOAD_DIR>/<sanitized_tag>/<post_id>_<filename>`
- **Comics (artist link):** `<DOWNLOAD_DIR>/<site>_<artist>/<album>/<chapter>/001.jpg` (single-chapter albums save directly inside `<album>/001.jpg`)
- **Comics (album link):** `<DOWNLOAD_DIR>/<site>_<album>/<chapter>/001.jpg` (or `<site>_<album>/001.jpg` for single-chapter albums)
- **Comics (chapter link):** `<DOWNLOAD_DIR>/<site>_<album>/<chapter>/001.jpg`

---

## Changelog and Tech Stack

See [CHANGELOG.md](CHANGELOG.md) for version history and detailed release notes.

| Layer | Technologies |
| :--- | :--- |
| Backend | Node.js, Express 5, Axios, Cheerio, Archiver, SQLite3, node-cron, bcryptjs, jsonwebtoken, dotenv |
| Frontend | HTML5, CSS3, Vanilla JavaScript, Server-Sent Events (SSE) |
| Packaging | Docker, Docker Compose, GitHub Actions (`ghcr.io`) |
