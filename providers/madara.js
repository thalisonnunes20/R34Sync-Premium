const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const SUPPORTED_SITES = {
    allporncomic: {
        id: 'allporncomic',
        name: 'AllPornComic',
        hosts: ['allporncomic.com', 'www.allporncomic.com'],
        artistPrefixes: ['/porncomicartist/'],
        comicPrefixes: ['/porncomic/']
    },
    novelcrow: {
        id: 'novelcrow',
        name: 'NovelCrow',
        hosts: ['novelcrow.com', 'www.novelcrow.com'],
        artistPrefixes: ['/comic-artist/'],
        comicPrefixes: ['/comic/']
    }
};

const VALID_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];
const MIME_TO_EXT = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif'
};

const PLACEHOLDER_PATTERNS = ['loading.gif', 'spacer.gif', 'blank.gif', 'logo', 'avatar'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sanitizeTopFolder(name) {
    if (!name || typeof name !== 'string') return 'comic_download';
    const cleaned = name
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 100);
    return cleaned || 'comic_download';
}

function sanitizeSubfolder(name) {
    if (!name || typeof name !== 'string') return 'album';
    let cleaned = name;
    try {
        cleaned = decodeURIComponent(cleaned);
    } catch (e) {
        // Keep raw string if malformed URI sequence
    }
    cleaned = cleaned
        .replace(/\.\./g, '_')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/g, '')
        .slice(0, 100);
    return cleaned || 'album';
}

function findSiteByHost(hostname) {
    const lower = String(hostname || '').toLowerCase();
    for (const site of Object.values(SUPPORTED_SITES)) {
        if (site.hosts.includes(lower)) {
            return site;
        }
    }
    return null;
}

function isAllowedHost(hostname, site) {
    return site.hosts.includes(String(hostname || '').toLowerCase());
}

function parseComicUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
        return { error: 'Informe um link válido.' };
    }

    let parsed;
    try {
        parsed = new URL(rawUrl.trim());
    } catch (e) {
        return { error: 'Link inválido. Certifique-se de incluir https://.' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { error: 'Apenas links HTTP ou HTTPS são suportados.' };
    }

    const site = findSiteByHost(parsed.hostname);
    if (!site) {
        return { error: 'Site não suportado. Use links do allporncomic.com ou novelcrow.com.' };
    }

    const origin = parsed.origin;
    // Normalize pathname: strip trailing slashes and pagination suffix (/page/2)
    let normalizedPath = parsed.pathname.replace(/\/+$/, '');
    normalizedPath = normalizedPath.replace(/\/page\/\d+$/i, '');
    if (!normalizedPath.startsWith('/')) {
        normalizedPath = '/' + normalizedPath;
    }

    // Check artist URL prefixes
    for (const prefix of site.artistPrefixes) {
        const lowerPath = (normalizedPath + '/').toLowerCase();
        if (lowerPath.startsWith(prefix.toLowerCase())) {
            const rest = (normalizedPath + '/').slice(prefix.length).replace(/^\/+|\/+$/g, '');
            const parts = rest.split('/').filter(Boolean);
            if (parts.length >= 1) {
                const artistSlug = parts[0];
                return {
                    site,
                    type: 'artist',
                    slug: artistSlug,
                    canonicalUrl: `${origin}${prefix}${artistSlug}/`,
                    folderName: sanitizeTopFolder(`${site.id}_${artistSlug}`)
                };
            }
        }
    }

    // Check comic/album/chapter URL prefixes
    for (const prefix of site.comicPrefixes) {
        const lowerPath = (normalizedPath + '/').toLowerCase();
        if (lowerPath.startsWith(prefix.toLowerCase())) {
            const rest = (normalizedPath + '/').slice(prefix.length).replace(/^\/+|\/+$/g, '');
            const parts = rest.split('/').filter(Boolean);
            if (parts.length === 1) {
                const albumSlug = parts[0];
                return {
                    site,
                    type: 'album',
                    slug: albumSlug,
                    canonicalUrl: `${origin}${prefix}${albumSlug}/`,
                    folderName: sanitizeTopFolder(`${site.id}_${albumSlug}`)
                };
            }
            if (parts.length >= 2) {
                const albumSlug = parts[0];
                const chapterSlug = parts[1];
                return {
                    site,
                    type: 'chapter',
                    albumSlug,
                    chapterSlug,
                    slug: `${albumSlug}_${chapterSlug}`,
                    canonicalUrl: `${origin}${prefix}${albumSlug}/${chapterSlug}/`,
                    folderName: sanitizeTopFolder(`${site.id}_${albumSlug}`)
                };
            }
        }
    }

    return { error: 'Link inválido. Cole o link de um artista, álbum ou capítulo do AllPornComic ou NovelCrow.' };
}

function isCloudflareOrAntiBot(status, html) {
    if (status === 403 || status === 429 || status === 503) {
        return true;
    }
    if (typeof html !== 'string' || !html) {
        return false;
    }
    const markers = [
        'cf-turnstile',
        'challenges.cloudflare.com',
        'Just a moment...',
        'Checking your browser',
        'Attention Required! | Cloudflare'
    ];
    return markers.some((marker) => html.includes(marker));
}

function isPrivateIpv4(ip) {
    const parts = ip.split('.');
    if (parts.length !== 4) return false;
    const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
    if (nums.some((n) => n < 0 || n > 255)) return false;
    const [a, b] = nums;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
}

function isPrivateOrLocalHost(hostname) {
    let host = String(hostname || '').trim().toLowerCase();
    if (!host) return true;

    // Strip IPv6 brackets
    if (host.startsWith('[') && host.endsWith(']')) {
        host = host.slice(1, -1);
    }

    // Local/internal DNS names
    if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal')
    ) {
        return true;
    }

    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
    if (host.startsWith('::ffff:')) {
        const mapped = host.slice('::ffff:'.length);
        if (isPrivateIpv4(mapped)) return true;
        // Also handle hex form (e.g. ::ffff:7f00:1) by rejecting all mapped loopback/private conservatively via URL check below
    }

    // IPv6 loopback, unspecified, link-local (fe80::/10), and ULA (fc00::/7)
    if (host === '::1' || host === '::' || host === '0:0:0:0:0:0:0:1' || host === '0:0:0:0:0:0:0:0') {
        return true;
    }
    if (host.includes(':')) {
        const firstHextet = host.split(':')[0];
        if (/^[0-9a-f]{1,4}$/.test(firstHextet)) {
            const val = parseInt(firstHextet, 16);
            // fe80::/10 (fe80 - febf) or fc00::/7 (fc00 - fdff)
            if ((val >= 0xfe80 && val <= 0xfebf) || (val >= 0xfc00 && val <= 0xfdff)) {
                return true;
            }
        }
    }

    // IPv4 literal check
    if (isPrivateIpv4(host)) {
        return true;
    }

    return false;
}

async function fetchHtml(url, referer) {
    const headers = {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,pt-BR;q=0.8'
    };
    if (referer) {
        headers.Referer = referer;
    }

    const res = await axios.get(url, {
        timeout: 30000,
        maxRedirects: 5,
        maxContentLength: 10 * 1024 * 1024,
        maxBodyLength: 10 * 1024 * 1024,
        validateStatus: () => true,
        headers
    });

    const status = res.status;
    const html = typeof res.data === 'string' ? res.data : '';

    if (status === 404) {
        return { notFound: true, status: 404, html: '' };
    }

    if (isCloudflareOrAntiBot(status, html)) {
        throw new Error(`Acesso bloqueado pelo site (Cloudflare/anti-bot ou limite de requisições — HTTP ${status}). Tente novamente mais tarde.`);
    }

    if (status >= 400) {
        throw new Error(`Erro HTTP ${status} ao acessar a página.`);
    }

    return { notFound: false, status, html };
}

function matchComicPathParts(pathname, site) {
    const normalized = String(pathname || '').replace(/\/+$/, '') + '/';
    const lower = normalized.toLowerCase();
    for (const prefix of site.comicPrefixes) {
        if (lower.startsWith(prefix.toLowerCase())) {
            const rest = normalized.slice(prefix.length).replace(/^\/+|\/+$/g, '');
            const parts = rest.split('/').filter(Boolean);
            return { prefix, parts };
        }
    }
    return null;
}

function extractAlbumLinksFromHtml(html, site, baseUrl) {
    const $ = cheerio.load(html || '');
    const selectors = [
        '.page-item-detail .post-title a',
        '.c-tabs-item__content .post-title a',
        '.manga .post-title a',
        '.item-summary .post-title a',
        'h3.h5 a',
        'h2.h5 a',
        'a[href]'
    ];

    const seen = new Set();
    const albums = [];

    for (const selector of selectors) {
        const nodes = $(selector);
        if (!nodes.length) continue;

        nodes.each((_, el) => {
            const href = $(el).attr('href');
            if (!href) return;

            let resolved;
            try {
                resolved = new URL(href.trim(), baseUrl);
            } catch (e) {
                return;
            }

            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
            if (!isAllowedHost(resolved.hostname, site)) return;

            const matched = matchComicPathParts(resolved.pathname, site);
            if (!matched || matched.parts.length !== 1) return;

            const slug = matched.parts[0];
            if (/^page$/i.test(slug)) return;

            const normalizedUrl = `${resolved.origin}${matched.prefix}${slug}/`;
            if (seen.has(normalizedUrl)) return;
            seen.add(normalizedUrl);

            const title = ($(el).text() || $(el).attr('title') || slug).replace(/\s+/g, ' ').trim() || slug;
            albums.push({ url: normalizedUrl, slug, title });
        });

        // If a specific selector yielded albums, stop before trying broader fallbacks
        if (albums.length > 0) {
            break;
        }
    }

    return albums;
}

function extractChaptersFromHtml(html, site, albumUrl) {
    const $ = cheerio.load(html || '');

    let fallbackSlug = 'album';
    try {
        const u = new URL(albumUrl);
        const matched = matchComicPathParts(u.pathname, site);
        if (matched && matched.parts.length >= 1) {
            fallbackSlug = matched.parts[0];
        }
    } catch (e) {
        // Ignore invalid albumUrl
    }

    const albumTitle = (
        $('.post-title h1').first().text() ||
        $('h1').first().text() ||
        fallbackSlug
    ).replace(/\s+/g, ' ').trim() || fallbackSlug;

    const selectors = [
        '.wp-manga-chapter a',
        'li.wp-manga-chapter > a',
        '.version-chap a',
        '.listing-chapters_wrap a'
    ];

    const seen = new Set();
    const chapters = [];

    for (const selector of selectors) {
        $(selector).each((_, el) => {
            const href = $(el).attr('href');
            if (!href) return;

            let resolved;
            try {
                resolved = new URL(href.trim(), albumUrl);
            } catch (e) {
                return;
            }

            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
            if (!isAllowedHost(resolved.hostname, site)) return;

            const matched = matchComicPathParts(resolved.pathname, site);
            if (!matched || matched.parts.length < 2) return;

            const albumSlug = matched.parts[0];
            const chapterSlug = matched.parts[1];
            const normalizedUrl = `${resolved.origin}${matched.prefix}${albumSlug}/${chapterSlug}/`;

            if (seen.has(normalizedUrl)) return;
            seen.add(normalizedUrl);

            const title = ($(el).text() || $(el).attr('title') || chapterSlug).replace(/\s+/g, ' ').trim() || chapterSlug;
            chapters.push({ url: normalizedUrl, slug: chapterSlug, title });
        });
    }

    // Madara lists newest chapters first; reverse so oldest/Chapter 1 comes first
    chapters.reverse();

    return { albumTitle, chapters };
}

function isPlaceholderImage(urlStr) {
    const lower = urlStr.toLowerCase();
    return PLACEHOLDER_PATTERNS.some((pattern) => lower.includes(pattern));
}

function extractImagesFromHtml(html, chapterUrl) {
    const $ = cheerio.load(html || '');
    const containerSelectors = [
        '.reading-content img',
        '.read-container img',
        '.page-break img',
        '.text-left img'
    ];

    let nodes = $();
    for (const sel of containerSelectors) {
        const found = $(sel);
        if (found.length > 0) {
            nodes = found;
            break;
        }
    }

    if (nodes.length === 0) {
        nodes = $('img.wp-manga-chapter-img');
    }

    const attrOrder = ['data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'src'];
    const seen = new Set();
    const images = [];

    nodes.each((_, el) => {
        const img = $(el);
        let rawUrl = '';

        for (const attr of attrOrder) {
            const candidate = img.attr(attr);
            if (candidate && candidate.trim() && !candidate.trim().toLowerCase().startsWith('data:')) {
                rawUrl = candidate.trim();
                break;
            }
        }

        if (!rawUrl) return;

        let resolved;
        try {
            resolved = new URL(rawUrl, chapterUrl);
        } catch (e) {
            return;
        }

        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;

        const finalUrl = resolved.href;
        if (isPlaceholderImage(finalUrl)) return;
        if (seen.has(finalUrl)) return;

        seen.add(finalUrl);
        images.push(finalUrl);
    });

    return images;
}

async function listArtistAlbums(parsed, { isCancelled, onStatus } = {}) {
    const seen = new Set();
    const allAlbums = [];
    const maxPages = 100;

    for (let page = 1; page <= maxPages; page++) {
        if (isCancelled && isCancelled()) break;

        const pageUrl = page === 1 ? parsed.canonicalUrl : `${parsed.canonicalUrl}page/${page}/`;
        if (onStatus) {
            onStatus(`Buscando álbuns do artista (página ${page})... ${allAlbums.length} encontrados até agora.`);
        }

        const result = await fetchHtml(pageUrl, page > 1 ? parsed.canonicalUrl : undefined);
        if (result.notFound) {
            break;
        }

        const pageAlbums = extractAlbumLinksFromHtml(result.html, parsed.site, pageUrl);
        let addedCount = 0;

        for (const album of pageAlbums) {
            if (!seen.has(album.url)) {
                seen.add(album.url);
                allAlbums.push(album);
                addedCount++;
            }
        }

        if (onStatus) {
            onStatus(`Página ${page} analisada — ${allAlbums.length} álbuns encontrados.`);
        }

        if (addedCount === 0) {
            break;
        }

        await sleep(400);
    }

    return allAlbums;
}

function extractMangaId(html) {
    const $ = cheerio.load(html || '');
    const candidates = [
        $('#manga-chapters-holder').attr('data-id'),
        $('input[name="post_id"]').attr('value'),
        $('.rating-post-id').attr('value'),
        $('.rating-post-id').attr('data-id')
    ];

    for (const c of candidates) {
        if (c && /^\d+$/.test(String(c).trim())) {
            return String(c).trim();
        }
    }

    const match = String(html || '').match(/manga_id['"]?\s*[:=]\s*['"]?(\d+)/i);
    return match ? match[1] : null;
}

async function listAlbumChapters(albumUrl, site) {
    const result = await fetchHtml(albumUrl, albumUrl);
    if (result.notFound) {
        throw new Error(`Álbum não encontrado (HTTP 404): ${albumUrl}`);
    }

    let extracted = extractChaptersFromHtml(result.html, site, albumUrl);
    if (extracted.chapters.length > 0) {
        return extracted;
    }

    const albumTitle = extracted.albumTitle;

    // Fallback 1: Madara POST <albumUrl>/ajax/chapters/
    try {
        const ajaxUrl = `${albumUrl.replace(/\/$/, '')}/ajax/chapters/`;
        const ajaxRes = await axios.post(ajaxUrl, null, {
            timeout: 30000,
            validateStatus: () => true,
            headers: {
                'User-Agent': USER_AGENT,
                'Referer': albumUrl,
                'X-Requested-With': 'XMLHttpRequest'
            }
        });
        if (ajaxRes.status < 400 && typeof ajaxRes.data === 'string') {
            const ajaxExtracted = extractChaptersFromHtml(ajaxRes.data, site, albumUrl);
            if (ajaxExtracted.chapters.length > 0) {
                return { albumTitle, chapters: ajaxExtracted.chapters };
            }
        }
    } catch (e) {
        // Proceed to Fallback 2
    }

    // Fallback 2: Madara admin-ajax.php manga_get_chapters
    const mangaId = extractMangaId(result.html);
    if (mangaId) {
        try {
            const origin = new URL(albumUrl).origin;
            const adminAjaxUrl = `${origin}/wp-admin/admin-ajax.php`;
            const formBody = new URLSearchParams({
                action: 'manga_get_chapters',
                manga: mangaId
            }).toString();

            const ajaxRes = await axios.post(adminAjaxUrl, formBody, {
                timeout: 30000,
                validateStatus: () => true,
                headers: {
                    'User-Agent': USER_AGENT,
                    'Referer': albumUrl,
                    'X-Requested-With': 'XMLHttpRequest',
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
                }
            });
            if (ajaxRes.status < 400 && typeof ajaxRes.data === 'string') {
                const ajaxExtracted = extractChaptersFromHtml(ajaxRes.data, site, albumUrl);
                if (ajaxExtracted.chapters.length > 0) {
                    return { albumTitle, chapters: ajaxExtracted.chapters };
                }
            }
        } catch (e) {
            // Return initial empty result
        }
    }

    return extracted;
}

function getExtensionFromUrl(imageUrl) {
    try {
        const ext = path.extname(new URL(imageUrl).pathname).toLowerCase();
        if (VALID_IMAGE_EXTENSIONS.includes(ext)) {
            return ext;
        }
    } catch (e) {
        // Fallback below
    }
    return null;
}

function findExistingPageFile(destDir, paddedIndex) {
    for (const ext of VALID_IMAGE_EXTENSIONS) {
        const candidateName = `${paddedIndex}${ext}`;
        const candidatePath = path.join(destDir, candidateName);
        try {
            const stat = fs.statSync(candidatePath);
            if (stat.isFile() && stat.size > 0) {
                return candidateName;
            }
        } catch (e) {
            // Does not exist
        }
    }
    return null;
}

async function downloadImageFile(imageUrl, destDir, pageIndex, referer) {
    let parsedImg;
    try {
        parsedImg = new URL(imageUrl);
    } catch (e) {
        throw new Error('URL de imagem inválida.');
    }
    if (parsedImg.protocol !== 'http:' && parsedImg.protocol !== 'https:') {
        throw new Error('URL de imagem bloqueada (protocolo não permitido).');
    }
    if (isPrivateOrLocalHost(parsedImg.hostname)) {
        throw new Error('URL de imagem bloqueada (host privado/local não permitido).');
    }

    const paddedIndex = String(pageIndex + 1).padStart(3, '0');
    const existingName = findExistingPageFile(destDir, paddedIndex);
    if (existingName) {
        return { skipped: true, fileName: existingName };
    }

    const urlExt = getExtensionFromUrl(imageUrl);
    const response = await axios({
        method: 'GET',
        url: imageUrl,
        responseType: 'stream',
        timeout: 30000,
        maxRedirects: 5,
        maxContentLength: 50 * 1024 * 1024,
        validateStatus: () => true,
        headers: {
            'User-Agent': USER_AGENT,
            'Referer': referer,
            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        }
    });

    if (response.status >= 400) {
        if (response.data && typeof response.data.destroy === 'function') {
            response.data.destroy();
        }
        throw new Error(`HTTP ${response.status} ao baixar imagem.`);
    }

    const contentType = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType.startsWith('text/html')) {
        if (response.data && typeof response.data.destroy === 'function') {
            response.data.destroy();
        }
        throw new Error('Resposta HTML inesperada (possível bloqueio hotlink/Cloudflare)');
    }

    const finalExt = urlExt || MIME_TO_EXT[contentType] || '.jpg';
    const fileName = `${paddedIndex}${finalExt}`;
    const destPath = path.join(destDir, fileName);
    const partPath = `${destPath}.part`;

    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }

    try {
        const writer = fs.createWriteStream(partPath);
        await pipeline(response.data, writer);
        fs.renameSync(partPath, destPath);
        return { skipped: false, fileName };
    } catch (err) {
        try {
            if (fs.existsSync(partPath)) {
                fs.unlinkSync(partPath);
            }
        } catch (cleanupErr) {
            // Ignore cleanup failure
        }
        throw err;
    }
}

async function processComicDownload(taskId, parsed, downloadDir, activeDownloads) {
    const updateStatus = (patch) => {
        if (!taskId || !activeDownloads[taskId]) return;
        activeDownloads[taskId].status = { ...activeDownloads[taskId].status, ...patch };
        if (activeDownloads[taskId].sendUpdate) {
            activeDownloads[taskId].sendUpdate(activeDownloads[taskId].status);
        }
    };

    const isCancelled = () => Boolean(taskId && activeDownloads[taskId]?.cancelled);

    const handleCancel = () => {
        updateStatus({ state: 'error', message: 'Download cancelado pelo usuário.' });
        if (taskId && activeDownloads[taskId]?.deleteOnCancel) {
            try {
                fs.rmSync(downloadDir, { recursive: true, force: true });
            } catch (e) {
                // Ignore deletion failure
            }
        }
    };

    const siteLabel = parsed.site.name;
    let totalFiles = 0;
    let downloadedFiles = 0;
    let skippedFiles = 0;
    let failedFiles = 0;

    try {
        if (parsed.type === 'artist') {
            updateStatus({
                state: 'fetching_info',
                progressPercent: 0,
                message: `[${siteLabel}] Buscando álbuns de ${parsed.slug}...`
            });

            const albums = await listArtistAlbums(parsed, {
                isCancelled,
                onStatus: (msg) => updateStatus({ message: `[${siteLabel}] ${msg}` })
            });

            if (isCancelled()) {
                handleCancel();
                return;
            }

            if (albums.length === 0) {
                updateStatus({
                    state: 'error',
                    message: `[${siteLabel}] Nenhum álbum encontrado para este artista.`
                });
                return;
            }

            updateStatus({
                state: 'downloading',
                totalAlbums: albums.length,
                completedAlbums: 0,
                totalFiles: 0,
                downloadedFiles: 0,
                progressPercent: 0,
                message: `[${siteLabel}] ${albums.length} álbuns encontrados. Iniciando downloads...`
            });

            for (let aIdx = 0; aIdx < albums.length; aIdx++) {
                if (isCancelled()) {
                    handleCancel();
                    return;
                }

                const album = albums[aIdx];
                const albumFolder = path.join(downloadDir, sanitizeSubfolder(album.slug));
                if (!fs.existsSync(albumFolder)) {
                    fs.mkdirSync(albumFolder, { recursive: true });
                }

                updateStatus({
                    completedAlbums: aIdx,
                    message: `[${siteLabel}] Álbum ${aIdx + 1}/${albums.length} (${album.title}) — buscando capítulos...`
                });

                let chaptersData;
                try {
                    chaptersData = await listAlbumChapters(album.url, parsed.site);
                } catch (err) {
                    console.error(`[${siteLabel}] Erro ao listar capítulos de ${album.url}:`, err.message);
                    if (err.message.includes('Cloudflare/anti-bot')) {
                        throw err;
                    }
                    updateStatus({
                        completedAlbums: aIdx + 1,
                        progressPercent: Math.round(((aIdx + 1) / albums.length) * 100),
                        message: `[${siteLabel}] Erro no álbum ${album.title}, pulando...`
                    });
                    continue;
                }

                const chapters = chaptersData.chapters || [];
                if (chapters.length === 0) {
                    updateStatus({
                        completedAlbums: aIdx + 1,
                        progressPercent: Math.round(((aIdx + 1) / albums.length) * 100),
                        message: `[${siteLabel}] Nenhum capítulo encontrado em ${album.title}.`
                    });
                    await sleep(400);
                    continue;
                }

                for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
                    if (isCancelled()) {
                        handleCancel();
                        return;
                    }

                    const chapter = chapters[cIdx];
                    const chapterDir = chapters.length > 1
                        ? path.join(albumFolder, sanitizeSubfolder(chapter.slug))
                        : albumFolder;

                    let images = [];
                    try {
                        const pageResult = await fetchHtml(chapter.url, album.url);
                        if (!pageResult.notFound) {
                            images = extractImagesFromHtml(pageResult.html, chapter.url);
                        }
                    } catch (err) {
                        console.error(`[${siteLabel}] Erro ao ler capítulo ${chapter.url}:`, err.message);
                        if (err.message.includes('Cloudflare/anti-bot')) {
                            throw err;
                        }
                        continue;
                    }

                    if (images.length === 0) {
                        continue;
                    }

                    totalFiles += images.length;
                    updateStatus({ totalFiles });

                    for (let pIdx = 0; pIdx < images.length; pIdx++) {
                        if (isCancelled()) {
                            handleCancel();
                            return;
                        }

                        const albumFraction = (cIdx + ((pIdx + 1) / images.length)) / chapters.length;
                        const progressPercent = Math.min(99, Math.round(((aIdx + albumFraction) / albums.length) * 100));

                        try {
                            const dlResult = await downloadImageFile(images[pIdx], chapterDir, pIdx, chapter.url);
                            if (dlResult.skipped) {
                                skippedFiles++;
                            } else {
                                await sleep(250);
                            }
                            downloadedFiles++;
                            updateStatus({
                                downloadedFiles,
                                progressPercent,
                                message: `[${siteLabel}] Álbum ${aIdx + 1}/${albums.length} (${album.title}) — Cap. ${cIdx + 1}/${chapters.length} — ${dlResult.skipped ? 'Já existe' : 'Baixado'} ${dlResult.fileName}`
                            });
                        } catch (err) {
                            failedFiles++;
                            console.error(`[${siteLabel}] Erro ao baixar imagem ${images[pIdx]}:`, err.message);
                            updateStatus({
                                progressPercent,
                                message: `[${siteLabel}] Falha na página ${pIdx + 1} de ${album.title}, pulando...`
                            });
                        }
                    }

                    if (cIdx < chapters.length - 1) {
                        await sleep(400);
                    }
                }

                updateStatus({
                    completedAlbums: aIdx + 1,
                    progressPercent: Math.round(((aIdx + 1) / albums.length) * 100)
                });

                if (aIdx < albums.length - 1) {
                    await sleep(400);
                }
            }
        } else if (parsed.type === 'album') {
            updateStatus({
                state: 'fetching_info',
                totalAlbums: 1,
                completedAlbums: 0,
                progressPercent: 0,
                message: `[${siteLabel}] Buscando capítulos do álbum...`
            });

            const { albumTitle, chapters } = await listAlbumChapters(parsed.canonicalUrl, parsed.site);
            if (isCancelled()) {
                handleCancel();
                return;
            }

            if (chapters.length === 0) {
                updateStatus({
                    state: 'error',
                    message: `[${siteLabel}] Nenhum capítulo encontrado para este álbum.`
                });
                return;
            }

            // Pre-scan all chapters for exact totalFiles count
            const scannedChapters = [];
            for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
                if (isCancelled()) {
                    handleCancel();
                    return;
                }
                const chapter = chapters[cIdx];
                updateStatus({
                    message: `[${siteLabel}] Analisando capítulo ${cIdx + 1}/${chapters.length} (${chapter.title})...`
                });
                const pageResult = await fetchHtml(chapter.url, parsed.canonicalUrl);
                if (!pageResult.notFound) {
                    const images = extractImagesFromHtml(pageResult.html, chapter.url);
                    if (images.length > 0) {
                        scannedChapters.push({ chapter, images });
                        totalFiles += images.length;
                    }
                }
                if (cIdx < chapters.length - 1) {
                    await sleep(300);
                }
            }

            if (isCancelled()) {
                handleCancel();
                return;
            }

            if (totalFiles === 0) {
                updateStatus({
                    state: 'error',
                    message: `[${siteLabel}] Nenhuma imagem encontrada neste álbum.`
                });
                return;
            }

            updateStatus({
                state: 'downloading',
                totalAlbums: 1,
                completedAlbums: 0,
                totalFiles,
                downloadedFiles: 0,
                progressPercent: 0,
                message: `[${siteLabel}] Baixando ${albumTitle} (${totalFiles} páginas)...`
            });

            for (let cIdx = 0; cIdx < scannedChapters.length; cIdx++) {
                if (isCancelled()) {
                    handleCancel();
                    return;
                }

                const { chapter, images } = scannedChapters[cIdx];
                const chapterDir = scannedChapters.length > 1
                    ? path.join(downloadDir, sanitizeSubfolder(chapter.slug))
                    : downloadDir;

                for (let pIdx = 0; pIdx < images.length; pIdx++) {
                    if (isCancelled()) {
                        handleCancel();
                        return;
                    }

                    try {
                        const dlResult = await downloadImageFile(images[pIdx], chapterDir, pIdx, chapter.url);
                        if (dlResult.skipped) {
                            skippedFiles++;
                        } else {
                            await sleep(250);
                        }
                        downloadedFiles++;
                        const progressPercent = Math.round((downloadedFiles / totalFiles) * 100);
                        updateStatus({
                            downloadedFiles,
                            progressPercent,
                            message: `[${siteLabel}] ${albumTitle} — Cap. ${cIdx + 1}/${scannedChapters.length} — ${dlResult.skipped ? 'Já existe' : 'Baixado'} ${dlResult.fileName}`
                        });
                    } catch (err) {
                        failedFiles++;
                        console.error(`[${siteLabel}] Erro ao baixar imagem ${images[pIdx]}:`, err.message);
                        updateStatus({
                            message: `[${siteLabel}] Falha na página ${pIdx + 1} (${chapter.title}), pulando...`
                        });
                    }
                }

                if (cIdx < scannedChapters.length - 1) {
                    await sleep(400);
                }
            }

            updateStatus({ completedAlbums: 1 });
        } else if (parsed.type === 'chapter') {
            updateStatus({
                state: 'fetching_info',
                totalAlbums: 1,
                completedAlbums: 0,
                progressPercent: 0,
                message: `[${siteLabel}] Buscando imagens do capítulo...`
            });

            const pageResult = await fetchHtml(parsed.canonicalUrl, parsed.canonicalUrl);
            if (isCancelled()) {
                handleCancel();
                return;
            }

            if (pageResult.notFound) {
                updateStatus({
                    state: 'error',
                    message: `[${siteLabel}] Capítulo não encontrado (HTTP 404).`
                });
                return;
            }

            const images = extractImagesFromHtml(pageResult.html, parsed.canonicalUrl);
            if (images.length === 0) {
                updateStatus({
                    state: 'error',
                    message: `[${siteLabel}] Nenhuma imagem encontrada neste capítulo.`
                });
                return;
            }

            totalFiles = images.length;
            const chapterDir = path.join(downloadDir, sanitizeSubfolder(parsed.chapterSlug));

            updateStatus({
                state: 'downloading',
                totalAlbums: 1,
                completedAlbums: 0,
                totalFiles,
                downloadedFiles: 0,
                progressPercent: 0,
                message: `[${siteLabel}] Baixando ${totalFiles} páginas do capítulo ${parsed.chapterSlug}...`
            });

            for (let pIdx = 0; pIdx < images.length; pIdx++) {
                if (isCancelled()) {
                    handleCancel();
                    return;
                }

                try {
                    const dlResult = await downloadImageFile(images[pIdx], chapterDir, pIdx, parsed.canonicalUrl);
                    if (dlResult.skipped) {
                        skippedFiles++;
                    } else {
                        await sleep(250);
                    }
                    downloadedFiles++;
                    const progressPercent = Math.round((downloadedFiles / totalFiles) * 100);
                    updateStatus({
                        downloadedFiles,
                        progressPercent,
                        message: `[${siteLabel}] Cap. ${parsed.chapterSlug} — ${dlResult.skipped ? 'Já existe' : 'Baixado'} ${dlResult.fileName}`
                    });
                } catch (err) {
                    failedFiles++;
                    console.error(`[${siteLabel}] Erro ao baixar imagem ${images[pIdx]}:`, err.message);
                    updateStatus({
                        message: `[${siteLabel}] Falha na página ${pIdx + 1}, pulando...`
                    });
                }
            }

            updateStatus({ completedAlbums: 1 });
        }

        if (isCancelled()) {
            handleCancel();
            return;
        }

        if (totalFiles === 0) {
            updateStatus({
                state: 'error',
                message: `[${siteLabel}] Nenhuma imagem encontrada para baixar.`
            });
            return;
        }

        const details = [];
        if (skippedFiles > 0) details.push(`${skippedFiles} já existentes`);
        if (failedFiles > 0) details.push(`${failedFiles} falhas`);
        const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';

        updateStatus({
            state: 'completed',
            progressPercent: 100,
            message: `Download concluído com sucesso!${suffix}`
        });
    } catch (error) {
        if (isCancelled()) {
            handleCancel();
            return;
        }
        console.error(`[${siteLabel}] Erro no processo:`, error.message);
        updateStatus({
            state: 'error',
            message: `Ocorreu um erro: ${error.message}`
        });
    }
}

module.exports = {
    SUPPORTED_SITES,
    sanitizeTopFolder,
    sanitizeSubfolder,
    isPrivateOrLocalHost,
    parseComicUrl,
    extractAlbumLinksFromHtml,
    extractChaptersFromHtml,
    extractImagesFromHtml,
    listArtistAlbums,
    listAlbumChapters,
    downloadImageFile,
    processComicDownload
};
