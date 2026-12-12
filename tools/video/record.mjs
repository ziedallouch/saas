// Records the videos in scenario.mjs, one .webm each, with French captions and title cards burned in.
// Usage (from tools/video):  node record.mjs [--headed] [--only=<file name part>]
// Passwords: typed by the user in a visible Edge window, or DEMO_<ACCOUNT>_PASSWORD in their own shell.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accounts, videos } from './scenario.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
const size = { width: 1280, height: 720 };
const headed = process.argv.includes('--headed');
const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
// Unique per run, so "Démo vidéo {stamp}" never collides with what an earlier run created.
const stamp = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, '');
// Temporary password for the demo accounts the videos create: random per run, typed into a masked field, never stored.
const demoPassword = `Demo-${randomBytes(6).toString('hex')}`;
// {day+N}: a Monday 6+ weeks ahead that moves with each run (minute of the day), plus N days, so the requests a
// rerun files never overlap the previous run's (leave and missions refuse overlapping periods).
const monday = (() => {
    const d = new Date(); d.setUTCHours(12, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7 * (6 + (new Date().getHours() * 60 + new Date().getMinutes()) % 300));
    return d;
})();
const day = (n) => new Date(monday.getTime() + n * 864e5).toISOString().slice(0, 10);
const sub = (v) => (typeof v === 'string'
    ? v.replaceAll('{stamp}', stamp).replaceAll('{password}', demoPassword).replace(/\{day\+(\d+)\}/g, (_, n) => day(+n))
    : v);

// Injected in every page (Keycloak redirects reload the page, so an init script, not a one-off evaluate).
const overlay = () => {
    const el = (id, css) => {
        let e = document.getElementById(id);
        if (!e) { e = document.createElement('div'); e.id = id; e.style.cssText = css; document.body.appendChild(e); }
        return e;
    };
    window.__caption = (text) => {
        const bar = el('__demo_caption', 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);max-width:86%;z-index:2147483646;' +
            'background:rgba(17,24,39,.9);color:#fff;font:600 20px/1.45 Segoe UI,system-ui,sans-serif;padding:14px 24px;' +
            'border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.35);text-align:center;pointer-events:none;transition:opacity .3s');
        bar.textContent = text ?? '';
        bar.style.opacity = text ? '1' : '0';
    };
    window.__title = (title, subtitle) => {
        const card = el('__demo_title', 'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;' +
            'justify-content:center;gap:18px;background:linear-gradient(135deg,#0f766e,#134e4a 60%,#111827);color:#fff;' +
            'font-family:Segoe UI,system-ui,sans-serif;text-align:center;padding:0 10%;transition:opacity .4s;pointer-events:none');
        card.innerHTML = '';
        const h = document.createElement('div'); h.style.cssText = 'font-size:44px;font-weight:700;line-height:1.2'; h.textContent = title ?? '';
        const p = document.createElement('div'); p.style.cssText = 'font-size:22px;opacity:.85;line-height:1.5;white-space:pre-line'; p.textContent = subtitle ?? '';
        card.append(h, p);
        card.style.opacity = title ? '1' : '0';
    };
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (page) => page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
const menuReady = (page, timeout = 30000) => page.locator('.layout-menu').first().waitFor({ timeout });
const visible = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);

async function login(browser, a) {
    const pass = process.env[`DEMO_${a.key.toUpperCase()}_PASSWORD`];
    if (!pass) return manualLogin(a);
    const ctx = await browser.newContext({ viewport: size });
    const page = await ctx.newPage();
    await page.goto(a.url);
    await page.locator('#username').fill(a.user);
    await page.locator('#password').fill(pass);
    await page.locator('#kc-login').click();
    await menuReady(page).catch(() => { throw new Error(`login failed for ${a.user} on ${a.url}`); });
    const state = await ctx.storageState(); // the Keycloak SSO cookie: the recorded context signs in silently
    await ctx.close();
    return state;
}

// No password in the environment: a visible Edge window opens on the Keycloak form and the user signs in there.
async function manualLogin(a) {
    const win = await chromium.launch({ channel: 'msedge', headless: false });
    try {
        const ctx = await win.newContext({ viewport: size });
        const page = await ctx.newPage();
        await page.goto(a.url);
        await page.locator('#username').fill(a.user);
        await page.locator('#password').focus();
        console.log(`  ⌨ Connectez-vous dans la fenêtre Edge ouverte (${a.user}) — j'attends jusqu'à 5 min…`);
        await menuReady(page, 300000);
        return await ctx.storageState();
    } finally {
        await win.close();
    }
}

async function signedIn(browser, a) {
    const authFile = join(out, `.auth-${a.key}.json`); // out/ is gitignored
    if (existsSync(authFile)) {
        const ctx = await browser.newContext({ viewport: size, storageState: authFile });
        const page = await ctx.newPage();
        await page.goto(a.url);
        const alive = await menuReady(page, 15000).then(() => true, () => false);
        await ctx.close();
        if (alive) return authFile;
    }
    const state = await login(browser, a);
    writeFileSync(authFile, JSON.stringify(state));
    return state;
}

async function highlight(page, target, action) {
    await target.scrollIntoViewIfNeeded();
    await target.evaluate((el) => { el.style.outline = '3px solid #f59e0b'; el.style.outlineOffset = '2px'; });
    await pause(700);
    await action();
    await target.evaluate((el) => { el.style.outline = ''; }).catch(() => {}); // element may be gone after navigation
    await page.mouse.move(size.width * 0.7, size.height * 0.45); // off the slim sidebar, or its hover overlay covers the page
}

// A control named by a CSS selector ('#nt-name'), or by its <label>, placeholder, or aria-label.
const isCss = (name) => /^([#[.]|label\[)/.test(name);
const pick = (loc, last) => (last ? loc.last() : loc.first());
const field = (page, name, last) => pick(isCss(name) ? page.locator(name) : page.getByLabel(name, { exact: true })
    .or(page.getByPlaceholder(name, { exact: true }))
    .or(page.locator(`[aria-label="${name}"]`)), last);
// PrimeNG p-select / p-multiselect: the clickable box around the id or aria-label it was given.
const selectBox = (page, name, last) => pick(page.locator('.p-select, .p-multiselect')
    .filter({ has: page.locator(isCss(name) ? name : `[aria-label="${name}"]`) }), last);

const button = (page, name) => page.getByRole('button', { name, exact: true })
    .or(page.getByRole('button', { name })).first();

async function runStep(page, url, s) {
    const say = sub(s.say);
    if (s.title) {
        await page.evaluate(([t, st]) => { window.__caption(null); window.__title(t, st); }, [sub(s.title), sub(s.sub)]);
        await pause(s.hold ?? 4500);
        await page.evaluate(() => window.__title(null));
        await pause(400);
        return true;
    }
    if (say) { await page.evaluate((t) => window.__caption(t), say); await pause(s.lead ?? 1400); }
    if (s.menu) {
        // prefix match: an entry outside the tenant's pack reads "Planning (not in your pack)"
        const link = page.locator('.layout-menu a').filter({ hasText: new RegExp(`^\\s*${s.menu}(\\s|\\(|$)`) }).first();
        if (await link.isVisible().catch(() => false)) await highlight(page, link, () => link.click());
        else {
            const href = await link.getAttribute('href', { timeout: 3000 }).catch(() => null);
            if (!href) return false;
            await page.goto(new URL(href, url).href);
        }
    } else if (s.click || s.button) {
        // click: visible text or an icon button's aria-label ("Open Acme (dev)"); button: a button by its name
        const name = sub(s.click ?? s.button);
        const target = s.button ? button(page, name) : isCss(name) ? pick(page.locator(name), s.last) : pick(page.getByText(name, { exact: !!s.exact }).or(page.getByRole('button', { name, exact: !!s.exact })), s.last);
        if (!(await visible(target, s.timeout))) return false;
        await highlight(page, target, () => target.click());
    } else if (s.fill) {
        const target = field(page, s.fill, s.last);
        if (!(await visible(target, s.timeout))) return false;
        const native = await target.evaluate((el) => ['date', 'datetime-local', 'time'].includes(el.type)).catch(() => false);
        await highlight(page, target, async () => {
            if (native) return target.fill(sub(s.value)); // date inputs take YYYY-MM-DD, not keystrokes
            await target.click(); await target.fill(''); await target.pressSequentially(sub(s.value), { delay: 45 });
        });
    } else if (s.select) {
        // PrimeNG p-select / p-multiselect: open it, then pick the option(s) in its overlay
        const target = selectBox(page, s.select, s.last);
        if (!(await visible(target, s.timeout))) return false;
        await highlight(page, target, () => target.click());
        for (const o of [s.option].flat()) {
            const opt = typeof o === 'number' ? page.getByRole('option').nth(o) : page.getByRole('option', { name: sub(o) }).first();
            if (!(await visible(opt))) { await page.keyboard.press('Escape'); return false; }
            await pause(400);
            await opt.click();
        }
        if (Array.isArray(s.option)) await page.keyboard.press('Escape'); // a multiselect stays open
    } else if (s.goto) {
        await page.goto(new URL(s.goto, url).href);
    } else if (s.waitFor) {
        if (!(await visible(page.getByText(sub(s.waitFor)).first(), s.timeout ?? 60000))) return false;
    } else if (s.close) {
        // the open dialog's × (Escape is ignored while focus sits in some inputs)
        const dialog = page.locator('.p-dialog:visible').last();
        if (!(await visible(dialog, 6000))) return false;
        const x = dialog.locator('.p-dialog-close-button, .p-dialog-header-close')
            .or(dialog.getByRole('button', { name: /^(Cancel|Close)$/ })).first();
        if (await visible(x, 2000)) await highlight(page, x, () => x.click());
        else await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    } else if (s.press) {
        await page.keyboard.press(s.press);
    }
    await settle(page);
    if (say) await page.evaluate((t) => window.__caption(t), say); // re-show after a full reload
    await pause(s.hold ?? 2200);
    return true;
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: !headed });
const skipped = [];
try {
    for (const v of videos) {
        if (only && !v.file.includes(only)) continue;
        const a = { key: v.account, ...accounts[v.account] };
        console.log(`▶ ${v.file} (${a.user})`);
        const storageState = await signedIn(browser, a);
        const ctx = await browser.newContext({ viewport: size, storageState, recordVideo: { dir: out, size } });
        await ctx.addInitScript(overlay);
        const page = await ctx.newPage();
        // A refused API call explains a skipped step better than the screen does (toasts vanish).
        page.on('response', async (r) => {
            if (r.status() >= 400 && r.url().includes(':8081/')) console.warn(`    API ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => '')).slice(0, 200)}`);
        });
        await page.goto(a.url);
        await menuReady(page);
        await settle(page);
        for (const s of v.steps) {
            const what = s.title ?? (s.close && 'close dialog') ?? s.menu ?? s.click ?? s.button ?? s.fill ?? s.select ?? s.goto ?? s.waitFor ?? s.press ?? 'caption';
            const ok = await runStep(page, a.url, s).catch((e) => { console.warn(`    ${e.message.split('\n')[0]}`); return false; });
            console.log(`  ${ok ? '·' : '!'} ${sub(what)}${ok ? '' : '  — skipped'}`);
            if (!ok) {
                skipped.push(`${v.file}: ${sub(what)}`);
                // a refused submit leaves its modal open, and the modal would block every later click
                if (await page.locator('.p-dialog:visible').count()) await runStep(page, a.url, { close: true, hold: 500 }).catch(() => {});
            }
        }
        const video = page.video();
        await ctx.close(); // the video file is written on close
        const file = join(out, `${v.file}.webm`);
        renameSync(await video.path(), file);
        console.log(`  ✔ ${file}`);
    }
} finally {
    await browser.close();
}
console.log(skipped.length ? `\n${skipped.length} step(s) skipped:\n  ${skipped.join('\n  ')}` : '\nAll steps played.');
