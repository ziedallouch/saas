// Records the guided tour in scenario.mjs as one .webm per portal, with French captions burned in.
// Usage (from tools/video):  node record.mjs [--headed] [--only=1]
// Credentials come from the environment only (DEMO_*_USER / DEMO_*_PASSWORD), never from a file.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { portals } from './scenario.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
const size = { width: 1280, height: 720 };
const headed = process.argv.includes('--headed');
const only = Number(process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] ?? 0);

// Injected in every page (Keycloak redirects reload the page, so an init script, not a one-off evaluate).
const overlay = () => {
    window.__caption = (text) => {
        let bar = document.getElementById('__demo_caption');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = '__demo_caption';
            bar.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);max-width:86%;z-index:2147483647;' +
                'background:rgba(17,24,39,.88);color:#fff;font:600 20px/1.4 Segoe UI,system-ui,sans-serif;padding:14px 24px;' +
                'border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.35);text-align:center;pointer-events:none;transition:opacity .3s';
            document.body.appendChild(bar);
        }
        bar.textContent = text;
        bar.style.opacity = text ? '1' : '0';
    };
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (page) => page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
const menuReady = (page) => page.locator('.layout-menu').first().waitFor({ timeout: 30000 });

async function login(browser, p) {
    const user = process.env[p.userEnv] ?? p.defaultUser;
    const pass = process.env[p.passEnv];
    if (!pass) return manualLogin(p, user);
    const ctx = await browser.newContext({ viewport: size });
    const page = await ctx.newPage();
    await page.goto(p.url);
    await page.locator('#username').fill(user);
    await page.locator('#password').fill(pass);
    await page.locator('#kc-login').click();
    await menuReady(page).catch(async () => {
        const err = await page.locator('#input-error, .kc-feedback-text, .alert-error').first().textContent().catch(() => null);
        throw new Error(`login failed for ${user} on ${p.url}${err ? `: ${err.trim()}` : ''}`);
    });
    const state = await ctx.storageState(); // the Keycloak SSO cookie: the recorded context signs in silently
    await ctx.close();
    return state;
}

// No password in the environment: a visible Edge window opens on the Keycloak form and the user signs in there.
async function manualLogin(p, user) {
    const visible = await chromium.launch({ channel: 'msedge', headless: false });
    try {
        const ctx = await visible.newContext({ viewport: size });
        const page = await ctx.newPage();
        await page.goto(p.url);
        await page.locator('#username').fill(user);
        await page.locator('#password').focus();
        console.log(`  ⌨ Connectez-vous dans la fenêtre Edge ouverte (${user}) — j'attends jusqu'à 5 min…`);
        await page.locator('.layout-menu').first().waitFor({ timeout: 300000 });
        return await ctx.storageState();
    } finally {
        await visible.close();
    }
}

async function sessionAlive(browser, p, authFile) {
    const ctx = await browser.newContext({ viewport: size, storageState: authFile });
    try {
        const page = await ctx.newPage();
        await page.goto(p.url);
        return await page.locator('.layout-menu').first().waitFor({ timeout: 15000 }).then(() => true, () => false);
    } finally {
        await ctx.close();
    }
}

async function highlightClick(page, target) {
    await target.scrollIntoViewIfNeeded();
    await target.evaluate((el) => { el.style.outline = '3px solid #f59e0b'; el.style.outlineOffset = '2px'; });
    await pause(700);
    await target.click();
    await target.evaluate((el) => { el.style.outline = ''; }).catch(() => {}); // element may be gone after navigation
    await page.mouse.move(size.width * 0.7, size.height * 0.5); // off the slim sidebar, or its hover overlay covers the page
}

async function runStep(page, p, s) {
    if (s.say) { await page.evaluate((t) => window.__caption(t), s.say); await pause(1200); }
    if (s.menu) {
        // prefix match: an entry outside the tenant's pack reads "Planning (not in your pack)"
        const link = page.locator('.layout-menu a').filter({ hasText: new RegExp(`^\\s*${s.menu}(\\s|\\(|$)`) }).first();
        if (await link.isVisible().catch(() => false)) await highlightClick(page, link);
        else {
            const href = await link.getAttribute('href', { timeout: 3000 }).catch(() => null);
            if (!href) { console.warn(`  ! menu entry "${s.menu}" not in this user's menu — step skipped`); return; }
            await page.goto(new URL(href, p.url).href);
        }
    } else if (s.click) {
        // visible text, or an icon button's aria-label ("Open Acme (dev)")
        const target = page.getByText(s.click).or(page.getByRole('button', { name: s.click })).first();
        if (!(await target.waitFor({ timeout: 8000 }).then(() => true, () => false))) {
            console.warn(`  ! "${s.click}" not on the page — step skipped`);
            return;
        }
        await highlightClick(page, target);
    } else if (s.goto) {
        await page.goto(new URL(s.goto, p.url).href);
    }
    await settle(page);
    if (s.say) await page.evaluate((t) => window.__caption(t), s.say); // re-show after a full reload
    await pause(s.hold ?? 2500);
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: !headed });
try {
    for (const [i, p] of portals.entries()) {
        if (only && only !== i + 1) continue;
        console.log(`▶ ${p.name}`);
        // Reuse the last sign-in while its Keycloak session lives, so a re-run asks for no password (out/ is gitignored).
        const authFile = join(out, `.auth-${i + 1}.json`);
        const storageState = (existsSync(authFile) && (await sessionAlive(browser, p, authFile))) ? authFile : await login(browser, p);
        if (storageState !== authFile) writeFileSync(authFile, JSON.stringify(storageState));
        const ctx = await browser.newContext({ viewport: size, storageState, recordVideo: { dir: out, size } });
        await ctx.addInitScript(overlay);
        const page = await ctx.newPage();
        await page.goto(p.url);
        await menuReady(page);
        await settle(page);
        for (const s of p.steps) {
            console.log(`  · ${s.menu ?? s.click ?? s.goto ?? 'caption'}`);
            await runStep(page, p, s);
        }
        const video = page.video();
        await ctx.close(); // the video file is written on close
        const file = join(out, `${String(i + 1).padStart(2, '0')}-${p.url.endsWith('4200') ? 'plateforme' : 'client'}.webm`);
        renameSync(await video.path(), file);
        console.log(`  ✔ ${file}`);
    }
} finally {
    await browser.close();
}
