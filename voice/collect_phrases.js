/* Collects every phrase the games can say, straight from each game's own word lists.
   Usage (from the repo root):  node voice/collect_phrases.js  -> writes voice/phrases.json
   then:                         python3 voice/make_voice.py   -> records the missing clips
   Phrases built from two parts (like "That's the cat. Where's the dog?") are stored as their
   sentences; voice.js plays the sentences one after another. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

// For each game: code run inside the page that returns {lang: {w: [whole phrases], c: [phrases to split]}}
const GAMES = {
  'pop-the-bubbles': () => {
    const o = {};
    LANGS.filter(L => L.l).forEach(L => { o[L.l.slice(0, 2)] = { w: [L.hi, L.start, L.wow], c: [] }; });
    return o;
  },
  'peekaboo': () => ({
    en: { w: [...A.map(a => a.n), ...A.map(a => a.say), 'Yay! You found them all! Great job!', 'Hello!'], c: [] },
    uz: { w: [...A.map(a => a.un), ...A.map(a => a.us), "Barakalla! Hammasini topding! Zo'r!", 'Salom!'], c: [] },
  }),
  'find-the-animal': () => {
    const o = {};
    for (const l in W) {
      const L = W[l], ks = Object.keys(L.name), w = [L.hi, L.party, ...L.yes], c = [];
      ks.forEach(k => { w.push(L.where(L.name[k]), L.says(L.name[k], L.snd[k]));
        ks.forEach(m => { if (m !== k) c.push(L.oops(L.name[m], L.name[k])); }); });
      o[l] = { w, c };
    }
    return o;
  },
  'feed-the-pet': () => {
    const o = {};
    LANGS.filter(L => L.l).forEach(L => {
      o[L.l.slice(0, 2)] = { w: [...L.yum, L.fav, L.full, ...Object.values(L.pet), ...Object.values(L.food),
        ...Object.values(L.pet).map(L.hungry)], c: [] };
    });
    return o;
  },
  'match-game': () => {
    const o = {};
    LANGS.forEach((L, i) => {
      if (!L.l) return;
      const w = [...L.yay, L.no];
      CN.forEach(c => Object.values(SN).forEach(n => w.push([c[2] + ' ' + n[3], c[1][n[2]] + ' ' + n[1], c[0] + ' ' + n[0]][i])));
      o[L.l.slice(0, 2)] = { w, c: [] };
    });
    return o;
  },
  'color-game': () => {
    const o = {};
    LANGS.forEach((L, i) => {
      if (!L.l) return;
      o[L.l.slice(0, 2)] = { w: [...COLORS.map(c => c.n[i]), ...PICS.map(p => p.n && p.n[i]), ...L.yay, ['Draw!', 'Рисуй!', 'Chiz!'][i]], c: [] };
    });
    return o;
  },
  'car-garage': () => {
    const o = {};
    LANGS.filter(L => L.l).forEach(L => {
      const w = [], c = [];
      for (const k in L) { if (k === 'k' || k === 'l') continue; [].concat(L[k]).forEach(v => typeof v === 'string' && w.push(v)); }
      ['cow', 'sheep', 'duck', 'cat'].forEach(a => c.push(L.beep + ' ' + L[a]));
      o[L.l] = { w, c };
    });
    return o;
  },
  'chicken-party': () => {
    const o = {};
    LANGS.filter(L => L.l).forEach(L => {
      o[L.l] = { w: Object.keys(L).filter(k => k !== 'k' && k !== 'l').map(k => L[k]), c: [] };
    });
    return o;
  },
  'home': () => {
    const o = {};
    for (const l in TX) {
      const t = TX[l], parts = [t.wait];
      [t.warn('A'), t.up('A', 'B'), t.again('B'), t.hi('B'), t.who('A')].forEach(p => [].concat(p).forEach(x => typeof x === 'string' && parts.push(x)));
      o[l] = { w: parts, c: [] };
    }
    return o;
  },
};

const norm = t => String(t).replace(/\s+/g, ' ').trim();
const split = t => (norm(t).match(/[^.!?…]+[.!?…]*/g) || []).map(norm).filter(Boolean);

(async () => {
  const srv = http.createServer((q, r) => {
    let p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
    fs.createReadStream(p).pipe(r);
  }).listen(0);
  const port = srv.address().port, browser = await chromium.launch();
  const all = {}, perGame = {};
  for (const [g, fn] of Object.entries(GAMES)) {
    const page = await browser.newPage();
    // games redirect to the home page when opened on their own: drop that; some games keep their word lists inside a block, so put them on window
    const fix = t => t.replace("location.replace('../#'+n)", '0').replace(/\bconst (LANGS|A|W|CN|SN|COLORS|PICS|TX)\s*=\s*/g, 'const $1=window.$1=');
    // games redirect to the home page when opened on their own: drop that line here
    await page.route('**/index.html', async rt => { const r = await rt.fetch(); rt.fulfill({ response: r, body: fix(await r.text()) }); });
    await page.route(/\/$/, async rt => { const r = await rt.fetch(); rt.fulfill({ response: r, body: fix(await r.text()) }); });
    await page.goto(`http://localhost:${port}/${g === 'home' ? '' : g + '/'}`);
    await page.waitForTimeout(300);
    page.on('pageerror', e => console.log('ERR', g, e.message));
    const got = await page.evaluate(fn);
    perGame[g] = {};
    for (const l in got) {
      const set = new Set();
      got[l].w.filter(Boolean).forEach(t => set.add(norm(t)));
      got[l].c.filter(Boolean).forEach(t => split(t).forEach(s => set.add(s)));
      perGame[g][l] = [...set];
      (all[l] = all[l] || new Set());
      set.forEach(t => all[l].add(t));
      console.log(g, l, set.size);
    }
    await page.close();
  }
  await browser.close(); srv.close();
  const out = {};
  for (const l of Object.keys(all).sort()) out[l] = [...all[l]].sort();
  fs.writeFileSync(path.join(__dirname, 'phrases.json'), JSON.stringify(out, null, 1) + '\n');
  fs.writeFileSync(path.join(__dirname, 'games.json'), JSON.stringify(perGame, null, 1) + '\n');
  console.log('total', Object.fromEntries(Object.entries(out).map(([l, v]) => [l, v.length])));
})();
