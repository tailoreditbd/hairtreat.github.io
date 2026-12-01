const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const { root, origin, config, buildRedirects, resolveRoute, htmlFiles } = require('./seo-routing.cjs');
const redirects = buildRedirects();
const errors = [];
const activeHTML = text => text.replace(/<!--[\s\S]*?-->/g, '').replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, '');
function check(condition, message) { if (!condition) errors.push(message); }

for (const page of config.pages) {
    const file = path.join(root, page.file);
    check(fs.existsSync(file), 'Missing page file: ' + page.file);
    const html = activeHTML(fs.readFileSync(file, 'utf8'));
    const canonical = [...html.matchAll(/<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1]);
    check(canonical.length === 1 && canonical[0] === origin + page.url, 'Canonical mismatch: ' + page.file);
    check(!redirects.has(page.url), 'Canonical is a redirect source: ' + page.url);
    check(new RegExp('<meta[^>]*name="robots"[^>]*content="' + (page.index ? 'index, follow' : 'noindex, follow') + '"').test(html), 'Robots mismatch: ' + page.file);
    for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
        const href = match[1];
        if (/^(?:#|mailto:|tel:|javascript:)/i.test(href)) continue;
        const url = new URL(href, origin + '/');
        if (url.hostname !== 'hairtreat.com.bd' || /\.(?:php|pdf|svg|jpe?g|webp|png)$/i.test(url.pathname)) continue;
        const target = resolveRoute(url.pathname);
        check(target !== null, 'Unknown active internal link: ' + page.file + ' -> ' + href);
        check(target === url.pathname, 'Noncanonical active internal link: ' + page.file + ' -> ' + href);
    }
}
for (const [source, target] of redirects) {
    check(source !== target, 'Self redirect: ' + source);
    check(!redirects.has(target), 'Chained redirect: ' + source + ' -> ' + target);
    check(config.pages.some(page => page.url === target), 'Missing redirect target: ' + target);
}
const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
const submitted = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
check(new Set(submitted).size === submitted.length, 'Duplicate sitemap URL');
assert.deepEqual(submitted, config.pages.filter(page => page.index).map(page => origin + page.url));
for (const file of htmlFiles()) {
    const html = fs.readFileSync(file, 'utf8');
    check(!html.includes('data-clean-url-script'), 'Old address-bar script: ' + file);
    for (const match of activeHTML(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        if (/src=|application\/ld\+json|application\/json/.test(match[1])) continue;
        try { new vm.Script(match[2], { filename: file }); } catch (error) { errors.push(error.message + ': ' + file); }
    }
}
// Exercise the browser fallback without a browser, including local project prefixes.
const runtime = fs.readFileSync(path.join(root, 'js/site-routing.js'), 'utf8');
for (const [request, expected] of [
    ['/hair-treatments/method/fue', '/hair-transplant/method/fue/'],
    ['/hairtreat/hair-treatments/method/fue', '/hairtreat/hair-transplant/method/fue/'],
    ['/about/blog/top-10-hair-transplant-clinics-in-bangladesh', '/blog/top-10-hair-transplant-clinics-in-bangladesh/'],
    ['/doctors-profile', '/about/doctors-profile/'],
    ['/hair-transplant/method/fue/', null],
    ['/not-a-real-page', null]
]) {
    let actual = null;
    const location = { pathname: request, protocol: 'https:', origin, search: '?utm_source=test', hash: '#section', replace: value => { actual = value; } };
    vm.runInNewContext(runtime, { location, URL, document: { readyState: 'loading', addEventListener() {} } });
    assert.equal(actual, expected === null ? null : expected + location.search + location.hash);
}

async function verifyHTTP() {
    const base = process.argv.includes('--public') ? origin : 'http://localhost/hairtreat';
    const jobs = [
        ...config.pages.map(page => ({ request: page.url, status: 200 })),
        ...[...redirects].map(([request, target]) => ({ request, status: 301, target }))
    ];
    let index = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
        while (index < jobs.length) {
            const job = jobs[index++];
            try {
                const { stdout } = await exec('curl.exe', ['-sS', '-I', '--max-time', '15', base + job.request], { maxBuffer: 1024 * 1024 });
                const status = Number(stdout.match(/^HTTP\/\S+\s+(\d+)/)?.[1]);
                check(status === job.status, 'HTTP ' + status + ', expected ' + job.status + ': ' + job.request);
                if (job.target) check(stdout.match(/^location:\s*(.*)$/mi)?.[1].trim() === base + job.target, 'Wrong HTTP redirect: ' + job.request);
            } catch (error) { errors.push('HTTP check failed: ' + job.request + ' ' + error.message); }
        }
    }));
    console.log('Checked ' + jobs.length + ' HTTP responses at ' + base);
}

(async () => {
    if (process.argv.includes('--http') || process.argv.includes('--public')) await verifyHTTP();
    if (errors.length) {
        console.error([...new Set(errors)].join('\n'));
        console.error(errors.length + ' checks failed');
        process.exitCode = 1;
    } else console.log('PASS: ' + config.pages.length + ' canonical pages, ' + submitted.length + ' sitemap entries, ' + redirects.size + ' direct redirects, active links, inline scripts and browser fallback.');
})();
