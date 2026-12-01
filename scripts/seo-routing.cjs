/* One URL map for Apache, Cloudflare, HTML metadata and navigation. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const origin = 'https://hairtreat.com.bd';
const config = require('./seo-routes.json');
const routes = new Map(config.pages.map(page => [page.path, page]));
const strip = value => value.replace(/^\/+|\/+$/g, '').replace(/\/index\.html$/i, '').replace(/\.html$/i, '');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function resolveRoute(value) {
    let key = strip(value);
    if (key === 'index') key = '';
    if (config.aliases[key] !== undefined) key = config.aliases[key];
    if (routes.has(key)) return routes.get(key).url;
    key = key.replace(/^about\/blog(?=\/|$)/, 'blog');
    if (/^service-area\.html\//.test(key)) key = key.replace('service-area.html/', 'service-area/');
    key = key.replace(/uttura$/, 'uttara');
    if (config.aliases[key] !== undefined) key = config.aliases[key];
    if (routes.has(key)) return routes.get(key).url;
    let tail = key.replace(/^(?:hair-treatments|treatments|transplant|other-treatments)\//, '').replace(/^hair-transplant\//, '').replace(/^method\//, '');
    if (config.aliases[tail] !== undefined) tail = config.aliases[tail];
    return routes.get(tail)?.url || null;
}

function routeFile(url) {
    const page = config.pages.find(page => page.url === url);
    return page?.file;
}

function buildRedirects() {
    const redirects = new Map();
    function add(source, target) {
        const sourcePath = new URL(source, origin).pathname;
        const targetPath = new URL(target, origin).pathname;
        if (sourcePath === targetPath) return;
        if (!routeFile(targetPath)) throw new Error('Unknown redirect destination: ' + targetPath);
        const previous = redirects.get(sourcePath);
        if (previous && previous !== targetPath) throw new Error('Conflicting redirect: ' + sourcePath);
        redirects.set(sourcePath, targetPath);
    }
    for (const filename of config.legacyLists) {
        const text = fs.readFileSync(path.join(root, filename), 'utf8');
        for (const line of text.trim().split(/\r?\n/)) {
            const [source, target] = line.split(',');
            if (!source.includes('hairtreat.com.bd/')) continue;
            const sourcePath = new URL(source.startsWith('http') ? source : 'https://' + source).pathname;
            const targetPath = resolveRoute(sourcePath) || resolveRoute(new URL(target).pathname);
            if (!targetPath) throw new Error('Unmapped legacy URL: ' + source);
            add(sourcePath, targetPath);
            const previousTarget = new URL(target).pathname;
            const finalTarget = resolveRoute(previousTarget);
            if (finalTarget) add(previousTarget, finalTarget);
        }
    }
    for (const page of config.pages) {
        const base = page.path;
        for (const alias of base ? [base, base + '/', base + '.html', base + '/index.html'] : ['index.html']) add('/' + alias, page.url);
        add('/' + page.file, page.url);
    }
    for (const [alias] of Object.entries(config.aliases)) {
        const target = resolveRoute(alias);
        if (!target) throw new Error('Invalid alias: ' + alias);
        for (const suffix of ['', '/', '.html', '/index.html']) add('/' + alias + suffix, target);
    }
    return new Map([...redirects].sort(([a], [b]) => a.localeCompare(b)));
}

function normalizeLink(value) {
    if (!value || /^(?:#|mailto:|tel:|javascript:|data:)/i.test(value)) return value;
    let url;
    try { url = new URL(value, origin + '/'); } catch { return value; }
    if (!['hairtreat.com.bd', 'www.hairtreat.com.bd'].includes(url.hostname)) return value;
    const target = resolveRoute(url.pathname);
    if (!target) return value;
    const suffix = url.search + url.hash;
    return /^https?:\/\//i.test(value) ? origin + target + suffix : (target === '/' ? './' : target.slice(1)) + suffix;
}

function htmlFiles(dir = root) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        if (entry.name.startsWith('.') || ['documentation', 'images', 'webfonts', 'scripts'].includes(entry.name)) return [];
        const file = path.join(dir, entry.name);
        return entry.isDirectory() ? htmlFiles(file) : entry.name.endsWith('.html') ? [file] : [];
    });
}

module.exports = { root, origin, config, routes, resolveRoute, routeFile, buildRedirects, normalizeLink, htmlFiles, escape };
