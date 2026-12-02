// Kattenbeelden: de kat staat overal stil, ook in het welkom.
//
// Zonder browser: katten.json tegen de bestanden (18 stilstaande beelden
// van 400 x 480, per kat een stilstaand welkombeeld van 480 x 480 met
// alpha), de oude clips in het archief (goed en bijna in
// archief/katten-clips-v3/, het welkom in archief/katten-welkom-v1/),
// service worker en allowlist; Celebrate.toon zet meteen het beeld van een
// stand zonder clip of timer, spiegelen volgens de regel voor alle zes
// katten; laadKat laadt alleen de stilstaande beelden van de kat van de
// ronde; laadWelkom alleen het welkombeeld, nooit een clip of object-URL.
//
// In de browser (360 px): voor alle zes katten elk moment in een echte
// ronde meteen het stilstaande beeld, zonder verspringen, zonder clip en
// alleen de beelden van die kat; het gedag; en het welkom: het
// welkombeeld van de kat in de zeshoek, het beweegt niet, er wordt geen
// clip gehaald, ook bij reduced motion.
//
// Ook in WebKit: PW_BROWSER=webkit node --test tests/kattenclips.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { REPO, startBrowser, startServer, schermNetwerkAf, volgFouten } from "./lib/omgeving.mjs";
import { beantwoord, wachtOpScherm } from "./lib/schermen.mjs";

const lees = f => readFileSync(join(REPO, f), "utf8");
const MAP = "katten/clips/";
const ALLE = ["strepen", "tuxedo", "lapjes", "sokjes", "stippen", "rodestreep"];
const EIND = ["goed", "bijna"];
const KAT = JSON.parse(lees(MAP + "katten.json"));
const kijkt = (kat, stand) => (stand === "rust" ? KAT.katten[kat].goed.kijkt : KAT.katten[kat][stand].kijkt);
// een oude clip: uit de ronde (goed en bijna) of uit het welkom
const RONDECLIP = /katten\/clips\/[a-z]+-(goed|bijna)\.webp$/;
const WELKOMCLIP = /welkom-[a-z]+\.webp$/;

// ---------- WebP lezen ----------
// De chunks van een WebP-bestand: maat, alpha, aantal beelden, duur per
// beeld en hoe vaak hij speelt (0 is altijd).
function webp(buf) {
  assert.equal(buf.toString("ascii", 0, 4), "RIFF"); assert.equal(buf.toString("ascii", 8, 12), "WEBP");
  let maat = null, beelden = 0, lus = null, alpha = false;
  const duur = [];
  for (let o = 12; o + 8 <= buf.length;) {
    const soort = buf.toString("ascii", o, o + 4), n = buf.readUInt32LE(o + 4), d = o + 8;
    if (soort === "VP8X") { maat = [1 + buf.readUIntLE(d + 4, 3), 1 + buf.readUIntLE(d + 7, 3)]; alpha = !!(buf[d] & 0x10); }
    if (soort === "VP8L" && !maat) { const b = buf.readUInt32LE(d + 1); maat = [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1]; alpha = !!((b >> 28) & 1); }
    if (soort === "VP8 " && !maat) maat = [buf.readUInt16LE(d + 6) & 0x3fff, buf.readUInt16LE(d + 8) & 0x3fff];
    if (soort === "ANIM") lus = buf.readUInt16LE(d + 4);
    if (soort === "ANMF") { beelden++; duur.push(buf.readUIntLE(d + 12, 3)); }
    o = d + n + (n % 2);
  }
  return { maat, beelden: beelden || 1, lus, alpha, duur };
}

test("katten.json klopt met de bestanden: 18 stilstaande beelden en per kat een stilstaand welkombeeld (480 x 480, alpha)", () => {
  assert.deepEqual([KAT.breedte, KAT.hoogte], [400, 480]);
  assert.deepEqual(KAT.welkom, { breedte: 480, hoogte: 480 });
  assert.deepEqual(Object.keys(KAT.katten).sort(), [...ALLE].sort());
  const stil = [], welkom = [];
  for (const id of ALLE) {
    const k = KAT.katten[id];
    assert.equal(k.rust, `${id}-rust.webp`);
    stil.push(k.rust);
    for (const m of EIND) {
      assert.deepEqual(Object.keys(k[m]).sort(), ["eind", "kijkt"], `${id} ${m}: er staat nog een clip in katten.json`);
      assert.equal(k[m].eind, `${id}-${m}-eind.webp`);
      assert.ok(["rechts", "voor"].includes(k[m].kijkt), `${id} ${m}: kijkt ${k[m].kijkt}`);
      stil.push(k[m].eind);
    }
    assert.deepEqual(k.welkom, { stil: `welkom-${id}-stil.webp` }, id + ": het welkom in katten.json heeft nog een clip");
    const w = webp(readFileSync(join(REPO, MAP, k.welkom.stil)));
    assert.deepEqual(w.maat, [480, 480], k.welkom.stil + ": niet 480 x 480");
    assert.equal(w.beelden, 1, k.welkom.stil + " beweegt");
    assert.equal(w.alpha, true, k.welkom.stil + ": zonder alpha");
    welkom.push(k.welkom.stil);
  }
  assert.equal(stil.length, 18);
  for (const f of stil) {
    const b = webp(readFileSync(join(REPO, MAP, f)));
    assert.deepEqual(b.maat, [KAT.breedte, KAT.hoogte], f + ": niet 400 x 480");
    assert.equal(b.beelden, 1, f + " beweegt");
  }
  // niets anders in de map: geen clips meer
  assert.deepEqual(readdirSync(join(REPO, MAP)).sort(), [...stil, ...welkom, "katten.json"].sort());
});

test("de oude clips staan in het archief; service worker en allowlist hebben alleen de stilstaande beelden", () => {
  for (const id of ALLE) {
    for (const m of EIND) {
      assert.ok(!existsSync(join(REPO, MAP, `${id}-${m}.webp`)), `${MAP}${id}-${m}.webp staat er nog`);
      assert.ok(existsSync(join(REPO, "archief/katten-clips-v3", `${id}-${m}.webp`)), `archief/katten-clips-v3/${id}-${m}.webp ontbreekt`);
    }
    assert.ok(!existsSync(join(REPO, MAP, `welkom-${id}.webp`)), `${MAP}welkom-${id}.webp staat er nog`);
    assert.ok(existsSync(join(REPO, "archief/katten-welkom-v1", `welkom-${id}.webp`)), `archief/katten-welkom-v1/welkom-${id}.webp ontbreekt`);
  }
  const schil = [...lees("sw.js").matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]);
  const bestanden = readdirSync(join(REPO, MAP)).map(f => MAP + f);
  for (const f of bestanden) assert.ok(schil.includes(f), f + " niet in SCHIL");
  assert.deepEqual(schil.filter(f => RONDECLIP.test(f) || WELKOMCLIP.test(f)), [], "een oude clip staat nog in SCHIL");
  assert.deepEqual(schil.filter(f => /^katten\//.test(f) && !f.startsWith(MAP)), [], "oude kattenbeelden staan nog in SCHIL");
  // .assetsignore met de regels van git uitgevoerd: wat online gaat en wat niet
  const online = pad => spawnSync("git", ["-c", "core.excludesFile=" + join(REPO, ".assetsignore"), "check-ignore", "--no-index", "-q", pad], { cwd: REPO }).status === 1;
  for (const f of bestanden) assert.ok(online(f), f + " gaat niet online (.assetsignore)");
  for (const f of ["katten/clips/LEESMIJ.md", "katten/clips/.DS_Store", "katten/ander/x.webp", "archief/katten-clips-v3/strepen-goed.webp", "archief/katten-welkom-v1/welkom-strepen.webp", "cats/katten.zip"]) {
    assert.ok(!online(f), f + " zou online gaan");
  }
  // nergens in de app een verwijzing naar een clip
  for (const f of ["index.html", "celebrate.js", "ui.js", "designsystem.html"]) {
    assert.doesNotMatch(lees(f), /\.anim\b|\{ lus: true \}|uitlopen\(|Celebrate\.speler\b|\bspeler\(|welkomSpeler|createObjectURL/, f + " speelt nog een clip");
  }
});

// ---------- zonder browser ----------
// celebrate.js in een eigen context met een nep-klok, nep-URL's, een
// nep-Image en een fetch die de bestanden uit de repo leest.
function laad({ reduced = false, kapot = [], metImage = true } = {}) {
  let volg = 1;
  const timers = new Map();
  const urls = { gemaakt: [], weg: [] };
  const opgehaald = [], plaatjes = [];
  const ctx = vm.createContext({
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: (f, ms) => { const id = volg++; timers.set(id, { f, ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    URL: {
      createObjectURL: b => { const u = "blob:test/" + urls.gemaakt.length + "/" + b.pad; urls.gemaakt.push(u); return u; },
      revokeObjectURL: u => { urls.weg.push(u); }
    },
    fetch: async pad => {
      opgehaald.push(pad);
      if (kapot.some(k => pad.includes(k))) throw new TypeError("offline");
      const buf = readFileSync(join(REPO, pad));
      return { ok: true, json: async () => JSON.parse(buf.toString("utf8")), blob: async () => ({ pad, size: buf.length }) };
    }
  });
  ctx.window = ctx;
  ctx.matchMedia = () => ({ matches: reduced });
  if (metImage) ctx.Image = function () {
    let src = "";
    const o = { decode: async () => { if (kapot.some(k => src.includes(k))) throw new Error("offline"); } };
    Object.defineProperty(o, "src", { set: v => { src = v; plaatjes.push(v); } });
    return o;
  };
  vm.runInContext(lees("celebrate.js"), ctx);
  return { C: ctx.Celebrate, urls, opgehaald, plaatjes, timers };
}
// een nep-<img> die bijhoudt welk beeld er stond
function nepImg() {
  const klassen = new Set(), attr = {}, log = [];
  let src = "";
  return {
    log, attr,
    get src() { return src; }, set src(v) { src = v; log.push(v); },
    setAttribute(k, v) { attr[k] = String(v); }, getAttribute: k => (k === "src" ? src : k in attr ? attr[k] : null),
    classList: { toggle: (c, aan) => { (aan ?? !klassen.has(c)) ? klassen.add(c) : klassen.delete(c); return klassen.has(c); }, contains: c => klassen.has(c) }
  };
}

test("Celebrate.toon: elk moment meteen het stilstaande beeld, geen clip, geen timer, geen object-URL; voor alle zes katten", async () => {
  for (const reduced of [false, true]) {
    const { C, timers, urls, opgehaald } = laad({ reduced });
    assert.equal(C.speler, undefined, "Celebrate.speler bestaat nog");
    assert.equal(await C.laadCatalogus().then(c => !!c), true, "katten.json laadt niet");
    for (const id of ALLE) {
      const img = nepImg();
      for (const m of ["rust", "goed", "bijna", "goed", "rust", "bijna"]) {
        assert.equal(C.toon(img, id, m, "rechts"), true);
        const beeld = m === "rust" ? "rust" : m + "-eind";
        assert.equal(img.src, MAP + (m === "rust" ? `${id}-rust.webp` : `${id}-${m}-eind.webp`), `${id} ${m}`);
        assert.equal(img.getAttribute("data-beeld"), beeld);
        assert.equal(img.getAttribute("data-kat"), id);
      }
    }
    assert.equal(timers.size, 0, "er loopt een timer");
    assert.equal(urls.gemaakt.length, 0, "een object-URL in de ronde");
    assert.deepEqual(opgehaald.filter(p => p !== MAP + "katten.json"), [], "toon haalt iets op");
  }
  // onbekende kat: niets
  const { C } = laad();
  await C.laadCatalogus();
  const img = nepImg();
  assert.equal(C.toon(img, "bestaatniet", "goed", "rechts"), false);
  assert.equal(img.src, "");
});

test("Celebrate.toon: spiegelen volgens de regel, voor alle zes katten (rechts en kijkt rechts: gespiegeld; voor: nooit; midden: nooit)", async () => {
  const { C } = laad();
  await C.laadCatalogus();
  for (const id of ALLE) for (const plaats of ["rechts", "midden"]) {
    const img = nepImg();
    for (const m of ["rust", "goed", "bijna"]) {
      C.toon(img, id, m, plaats);
      const moet = plaats === "rechts" && kijkt(id, m) === "rechts";
      assert.equal(img.classList.contains("gespiegeld"), moet, `${id} ${m} ${plaats}: gespiegeld hoort ${moet}`);
    }
  }
  assert.equal(C.spiegel("rechts", "rechts"), true);
  assert.equal(C.spiegel("voor", "rechts"), false);
  assert.equal(C.spiegel("rechts", "midden"), false);
  assert.equal(C.spiegel("rechts", "links"), false);
});

test("laadKat: alleen de stilstaande beelden van de kat van de ronde, nooit een clip", async () => {
  const { C, opgehaald, plaatjes } = laad();
  const g = await C.laadKat("lapjes");
  assert.equal(g.volledig, true);
  assert.deepEqual(opgehaald.filter(p => p !== MAP + "katten.json"), [], "laadKat haalt een clip op");
  assert.deepEqual([...plaatjes].sort(), [MAP + "lapjes-bijna-eind.webp", MAP + "lapjes-goed-eind.webp", MAP + "lapjes-rust.webp"]);
  // dezelfde kat nog een keer: niets nieuws; een andere kat: alleen die
  await C.laadKat("lapjes");
  assert.equal(plaatjes.length, 3);
  await C.laadKat("stippen");
  assert.deepEqual(plaatjes.slice(3).sort(), [MAP + "stippen-bijna-eind.webp", MAP + "stippen-goed-eind.webp", MAP + "stippen-rust.webp"]);
  assert.ok(!plaatjes.some(p => RONDECLIP.test(p) || p.includes("welkom")), "een clip of het welkom geladen in de ronde");
});

test("welkom: laadWelkom laadt alleen het stilstaande welkombeeld, nooit een clip of object-URL; er is geen speler meer", async () => {
  for (const reduced of [false, true]) for (const id of ALLE) {
    const { C, opgehaald, plaatjes, urls, timers } = laad({ reduced });
    assert.equal(C.welkomSpeler, undefined, "Celebrate.welkomSpeler bestaat nog");
    await C.laadCatalogus();
    const b = C.welkomBeeld(id);
    assert.deepEqual({ ...b }, { id, src: MAP + `welkom-${id}-stil.webp`, beeld: "welkom-stil", width: 480, height: 480 }, id + ": welkomBeeld");
    const g = await C.laadWelkom(id);
    assert.equal(g.volledig, true);
    assert.equal("clip" in g, false, id + ": laadWelkom houdt nog een clip bij");
    assert.deepEqual(opgehaald.filter(p => p !== MAP + "katten.json"), [], id + ": laadWelkom haalt een clip op");
    assert.deepEqual(plaatjes, [MAP + `welkom-${id}-stil.webp`]);
    assert.equal(urls.gemaakt.length, 0);
    assert.equal(timers.size, 0);
  }
});

test("welkom offline: een welkombeeld dat niet laadt breekt niets; het welkom is niet volledig", async () => {
  const { C } = laad({ kapot: ["welkom-strepen-stil.webp"] });
  assert.equal((await C.laadWelkom("strepen")).volledig, false);
  // geen katten.json: geen kat, geen welkom, geen fout
  const { C: zonder } = laad({ kapot: ["katten.json"] });
  assert.equal(await zonder.laadCatalogus(), null);
  assert.equal(zonder.welkomBeeld("strepen"), null);
  assert.equal((await zonder.laadWelkom("strepen")).volledig, false);
});

test("katten.json: een kat zonder goed welkombeeld houdt zijn beelden in de ronde maar krijgt geen welkom", () => {
  const kapot = JSON.parse(JSON.stringify(KAT));
  kapot.katten.sokjes.welkom.stil = "../geheim.webp";
  delete kapot.katten.stippen.welkom;
  const ctx = vm.createContext({ localStorage: { getItem: () => null, setItem: () => {} }, setTimeout, clearTimeout, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    fetch: async () => ({ ok: true, json: async () => kapot, blob: async () => ({}) }) });
  ctx.window = ctx; ctx.matchMedia = () => ({ matches: false });
  vm.runInContext(lees("celebrate.js"), ctx);
  return ctx.Celebrate.laadCatalogus().then(() => {
    const C = ctx.Celebrate;
    for (const id of ["sokjes", "stippen"]) {
      assert.ok(C.beeld(id, "goed"), id + " valt helemaal weg");
      assert.equal(C.welkomBeeld(id), null, id + " krijgt toch een welkom");
    }
    assert.ok(C.welkomBeeld("tuxedo"));
  });
});

test("katten.json: lukt het niet, dan geen kat en geen fout; de volgende keer wordt opnieuw geprobeerd", async () => {
  let stuk = true;
  const ctx = vm.createContext({ localStorage: { getItem: () => null, setItem: () => {} }, setTimeout, clearTimeout, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    fetch: async pad => { if (stuk) return { ok: false, status: 503 }; return { ok: true, json: async () => KAT, blob: async () => ({ pad }) }; } });
  ctx.window = ctx; ctx.matchMedia = () => ({ matches: false });
  vm.runInContext(lees("celebrate.js"), ctx);
  const C = ctx.Celebrate;
  assert.equal(await C.laadCatalogus(), null, "een 503 geeft toch een catalogus");
  assert.equal(C.beeld("tuxedo", "goed"), null);
  assert.equal((await C.laadKat("tuxedo")).volledig, false);
  stuk = false;
  assert.ok(await C.laadCatalogus(), "na herstel wordt katten.json niet opnieuw geprobeerd");
  assert.ok(C.beeld("tuxedo", "goed"));
});

// ---------- in de browser ----------
let browser, server, FRANS;
before(async () => {
  browser = await startBrowser(); server = await startServer();
  const c = vm.createContext({}); c.window = c; vm.runInContext(lees("lists.js"), c);
  FRANS = c.WORDLISTS.find(l => l.title === "Arrêt Apprendre");
});
after(async () => { await browser?.close(); await server?.stop(); });

// Volgt op elk frame het kattenbeeld, de spraakbalk en de kaart, elke
// wissel van beeld, en welke object-URL's er gemaakt en opgeruimd worden.
function volger() {
  const echtMaak = URL.createObjectURL.bind(URL), echtWeg = URL.revokeObjectURL.bind(URL);
  window.__urls = { gemaakt: [], weg: [], maten: [] };
  URL.createObjectURL = b => { const u = echtMaak(b); window.__urls.gemaakt.push(u); window.__urls.maten.push(b.size); return u; };
  URL.revokeObjectURL = u => { window.__urls.weg.push(u); return echtWeg(u); };
  window.__wissels = [];
  window.__vakken = [];
  const meet = () => {
    const img = document.querySelector("#scr-quiz:not([hidden]) #q-kat .kat, #scr-summary:not([hidden]) #sum-kat .kat");
    if (img) {
      const kaart = img.closest(".kat-kaart").lastElementChild.getBoundingClientRect();
      const r = img.getBoundingClientRect(), z = img.parentElement.querySelector(".spraak").getBoundingClientRect();
      const tot = n => Math.round(n * 10) / 10;
      const rand = img.parentElement.getBoundingClientRect();
      window.__vakken.push({ waar: img.parentElement.id, beeld: img.dataset.beeld, spiegel: img.classList.contains("gespiegeld"),
        layout: [img.offsetLeft, img.offsetTop, img.offsetWidth, img.offsetHeight, tot(rand.left - kaart.left), tot(rand.top - kaart.top), tot(rand.width), tot(rand.height)],
        img: [r.left - kaart.left, r.top - kaart.top, r.width, r.height].map(tot),
        zin: [z.left - kaart.left, z.top - kaart.top, z.width].map(tot), kaart: [kaart.left, kaart.width].map(tot) });
    }
    requestAnimationFrame(meet);
  };
  requestAnimationFrame(meet);
  new MutationObserver(lijst => {
    for (const m of lijst) if (m.target.matches?.(".kat, .welkom-kat") && m.attributeName === "data-beeld") {
      window.__wissels.push({ t: performance.now(), waar: m.target.parentElement?.id || m.target.className, beeld: m.target.dataset.beeld, src: m.target.getAttribute("src"),
        transform: getComputedStyle(m.target).transform });
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-beeld"] });
}

async function openRonde(kat, { reduced = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: "block", locale: "nl-NL",
    reducedMotion: reduced ? "reduce" : "no-preference" });
  const extern = await schermNetwerkAf(context);
  const sessie = { listId: FRANS.id, queue: [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ i, dir: null })), pos: 0, total: 8, attempts: {}, firstTry: {},
    done: 0, streak: 0, skipped: 0, startedAt: Date.now(), elapsedBefore: 0, actief: 0, laatsteActie: Date.now(), kind: "nieuw", kat };
  await context.addInitScript(([k, s]) => {
    if (sessionStorage.getItem("gezaaid")) return;
    sessionStorage.setItem("gezaaid", "1");
    localStorage.setItem(k, s); localStorage.setItem("overhoor:current", JSON.stringify(JSON.parse(s).listId));
  }, ["overhoor:session:pia:" + FRANS.id, JSON.stringify(sessie)]);
  await context.addInitScript(volger);
  const page = await context.newPage();
  const fouten = volgFouten(page);
  const verzoeken = [];
  page.on("request", r => { if (r.url().includes("/katten/")) verzoeken.push(new URL(r.url()).pathname.replace(/^\//, "")); });
  await page.goto(server.url + "/index.html");
  await wachtOpScherm(page, "scr-lessons");
  await page.locator(".lesson", { hasText: FRANS.title }).first().click(); await wachtOpScherm(page, "scr-home");
  await page.click("#btn-resume"); await wachtOpScherm(page, "scr-quiz");
  return { context, page, fouten, extern, verzoeken };
}
const beeldNu = page => page.locator("#q-kat .kat").evaluate(i => ({ beeld: i.dataset.beeld, kat: i.dataset.kat, src: i.getAttribute("src"),
  transform: getComputedStyle(i).transform, w: i.getAttribute("width"), h: i.getAttribute("height"), alt: i.getAttribute("alt"), anim: i.getAnimations().length }));
const GESPIEGELD = "matrix(-1, 0, 0, 1, 0, 0)";
// alle vakken van een scherm gelijk: niets verspringt. De getekende box
// mag alleen verschillen als de kat van kijkrichting wisselt, en dan
// minder dan een halve pixel (WebKit rondt een gespiegeld beeld anders af).
function geenSprong(vakken, waar, naam, minstens = 20) {
  const v = vakken.filter(x => x.waar === waar);
  assert.ok(v.length >= minstens, `${naam}: te weinig frames gemeten (${v.length})`);
  for (const sleutel of ["layout", "zin", "kaart"]) {
    const vormen = new Set(v.map(x => JSON.stringify(x[sleutel])));
    assert.equal(vormen.size, 1, `${naam}: ${sleutel} verspringt: ${[...vormen].join(" | ")}`);
  }
  for (const spiegel of [true, false]) {
    const vormen = new Set(v.filter(x => x.spiegel === spiegel).map(x => JSON.stringify(x.img)));
    assert.ok(vormen.size <= 1, `${naam}: het beeld verspringt${spiegel ? " (gespiegeld)" : ""}: ${[...vormen].join(" | ")}`);
  }
  const alle = v.map(x => x.img);
  for (let i = 0; i < 4; i++) {
    const verschil = Math.max(...alle.map(a => a[i])) - Math.min(...alle.map(a => a[i]));
    assert.ok(verschil < 0.5, `${naam}: het beeld verspringt ${verschil} px bij het wisselen van kijkrichting`);
  }
}

for (const kat of ALLE) {
  test(`${kat}: in de ronde staat de kat stil; rust, goed en bijna meteen als stilstaand beeld, geen clip geladen, op 360px zonder verspringen`, async () => {
    const { context, page, fouten, extern, verzoeken } = await openRonde(kat);
    const spiegel = stand => (kijkt(kat, stand) === "rechts" ? GESPIEGELD : "none");
    let b = await beeldNu(page);
    assert.deepEqual([b.kat, b.beeld, b.src], [kat, "rust", MAP + `${kat}-rust.webp`], "vraag open: niet de rust van de kat van de ronde");
    assert.deepEqual([b.w, b.h, b.alt], [String(KAT.breedte), String(KAT.hoogte), ""], "vaste maat uit katten.json en alt leeg");
    assert.equal(b.transform, spiegel("rust"), "rust: spiegelen klopt niet");
    for (const [goed, m] of [[true, "goed"], [true, "goed"], [false, "bijna"], [false, "bijna"]]) {
      await beantwoord(page, goed);
      b = await beeldNu(page);
      // meteen het eindbeeld, ook als we er meteen naar kijken
      assert.deepEqual([b.beeld, b.src], [m + "-eind", MAP + `${kat}-${m}-eind.webp`], `${m}: niet meteen het stilstaande beeld`);
      assert.equal(b.transform, spiegel(m), `${m}: spiegelen klopt niet`);
      await page.waitForTimeout(250);
      assert.equal((await beeldNu(page)).beeld, m + "-eind", `${m}: het beeld wisselt nog`);
      await page.click("#btn-next"); await page.locator("#btn-check").waitFor();
      assert.equal((await beeldNu(page)).beeld, "rust", "volgende vraag: niet de rust");
    }
    // nooit een clip: geen tussenbeeld, geen object-URL, geen css-beweging
    const w = await page.evaluate(() => window.__wissels.filter(x => x.waar === "q-kat"));
    assert.deepEqual(w.filter(x => !["rust", "goed-eind", "bijna-eind"].includes(x.beeld) || /^blob:/.test(x.src)), [], "er speelde toch een clip");
    assert.equal((await page.evaluate(() => window.__urls)).gemaakt.length, 0, "object-URL in de ronde");
    assert.equal((await beeldNu(page)).anim, 0, "er loopt een css-animatie op de kat");
    geenSprong(await page.evaluate(() => window.__vakken), "q-kat", kat);
    // alleen de stilstaande beelden van deze kat, geen clip en geen welkom
    assert.deepEqual(verzoeken.filter(p => RONDECLIP.test(p) || p.includes("welkom")), [], "een clip geladen in de ronde");
    assert.deepEqual(verzoeken.filter(p => !p.startsWith(MAP + kat + "-") && p !== MAP + "katten.json"), [], "beelden van een andere kat geladen");
    assert.deepEqual(fouten, []); assert.deepEqual(extern, []);
    await context.close();
  });
}

test("reduced motion in de ronde: hetzelfde stilstaande beeld, geen clip", async () => {
  const { context, page, fouten } = await openRonde("lapjes", { reduced: true });
  for (const [goed, m] of [[true, "goed"], [false, "bijna"]]) {
    await beantwoord(page, goed);
    const b = await beeldNu(page);
    assert.deepEqual([b.beeld, b.src], [m + "-eind", MAP + `lapjes-${m}-eind.webp`]);
    await page.click("#btn-next"); await page.locator("#btn-check").waitFor();
  }
  assert.equal((await page.evaluate(() => window.__urls)).gemaakt.length, 0);
  geenSprong(await page.evaluate(() => window.__vakken), "q-kat", "reduced motion", 3);
  assert.deepEqual(fouten, []);
  await context.close();
});

test("gedag: een gestopte ronde met veel fout meteen bijna-eind, een gewone ronde meteen goed-eind, zonder clip en zonder verspringen", async () => {
  for (const [fout, m] of [[true, "bijna"], [false, "goed"]]) {
    const { context, page, fouten, verzoeken } = await openRonde("stippen");
    await beantwoord(page, !fout); await page.click("#btn-next"); await page.locator("#btn-check").waitFor();
    await beantwoord(page, !fout);
    await page.click("#btn-quit"); await wachtOpScherm(page, "scr-summary");
    const b = await page.locator("#sum-kat .kat").evaluate(i => ({ beeld: i.dataset.beeld, src: i.getAttribute("src") }));
    assert.deepEqual(b, { beeld: m + "-eind", src: MAP + `stippen-${m}-eind.webp` }, "het gedag staat niet meteen stil");
    await page.waitForTimeout(600);
    const w = await page.evaluate(() => window.__wissels.filter(x => x.waar === "sum-kat"));
    assert.deepEqual(w.filter(x => x.beeld !== m + "-eind"), [], "het gedag speelt een clip");
    geenSprong(await page.evaluate(() => window.__vakken), "sum-kat", "gedag " + m);
    assert.deepEqual(verzoeken.filter(p => RONDECLIP.test(p)), []);
    assert.deepEqual(fouten, []);
    await context.close();
  }
});

// Het welkom openen en meten terwijl het staat: welk beeld, waar de kat
// staat ten opzichte van de zeshoek, de vorm en het vlak van de zeshoek,
// en twee momenten uit het beeld (om te zien of het beweegt).
async function openWelkom({ reduced = false, thema = "light" } = {}) {
  const context = await browser.newContext({ welkom: true, viewport: { width: 360, height: 780 }, colorScheme: thema, serviceWorkers: "block", locale: "nl-NL",
    reducedMotion: reduced ? "reduce" : "no-preference" });
  await schermNetwerkAf(context);
  await context.addInitScript(volger);
  const page = await context.newPage();
  const fouten = volgFouten(page);
  const verzoeken = [];
  page.on("request", r => { if (r.url().includes("/katten/")) verzoeken.push(new URL(r.url()).pathname.replace(/^\//, "")); });
  await page.goto(server.url + "/index.html");
  await page.locator("body > .welkom").waitFor({ state: "attached", timeout: 1500 });
  return { context, page, fouten, verzoeken };
}
const meetWelkom = page => page.evaluate(() => {
  const el = document.querySelector("body > .welkom"), img = el.querySelector(".welkom-kat"), z = el.querySelector(".welkom-podium > .welkom-zeshoek");
  const r = e => e.getBoundingClientRect();
  const vlak = z && getComputedStyle(z, "::before");
  return { beeld: img.dataset.beeld, kat: img.dataset.kat, src: img.getAttribute("src"), w: img.getAttribute("width"), h: img.getAttribute("height"),
    inPodium: img.parentElement.classList.contains("welkom-podium"), zeshoek: !!z,
    vorm: vlak?.clipPath, banen: vlak?.backgroundImage, schaduw: z && getComputedStyle(z).filter,
    doos: { top: r(img).top, bottom: r(img).bottom, left: r(img).left, right: r(img).right, w: r(img).width },
    vak: z && { top: r(z).top, bottom: r(z).bottom, left: r(z).left, right: r(z).right, w: r(z).width, h: r(z).height },
    anim: img.getAnimations().length, transform: getComputedStyle(img).transform };
});
// Wat er op het scherm staat waar de kat staat. drawImage op een canvas
// geeft bij een geanimeerd beeld altijd het eerste beeld, dus een echte
// schermafbeelding.
const momentopname = page => page.locator(".welkom-kat").screenshot({ animations: "allow" });
function keurZeshoek(m, naam) {
  assert.equal(m.inPodium, true, naam + ": de kat staat niet in het podium");
  assert.equal(m.zeshoek, true, naam + ": geen zeshoek");
  assert.match(m.vorm, /^polygon\(50% 0(%|px)?, 100% 25%, 100% 75%, 50% 100%, 0(%|px)? 75%, 0(%|px)? 25%\)$/, naam + ": geen staande zeshoek: " + m.vorm);
  // de drie lichte kaartbanen, ook in het donkere thema
  assert.match(m.banen, /linear-gradient\(115deg, rgb\(255, 255, 255\) 0(%|px)?, rgb\(255, 255, 255\) 45%, rgb\(247, 244, 254\) 45%, rgb\(247, 244, 254\) 75%, rgb\(239, 234, 252\) 75%, rgb\(239, 234, 252\) 100%\)/,
    naam + ": het vlak is niet de drie lichte banen: " + m.banen);
  assert.match(m.schaduw, /drop-shadow\(.*6px 0px\)/, naam + ": geen harde schaduw onder de zeshoek");
  // verhoudingen uit de opzet: zeshoek 260 x 300, kat 310 x 310, 25 links ervan, 26 boven de punt
  assert.ok(Math.abs(m.vak.w / m.vak.h - 260 / 300) < 0.01, naam + `: zeshoek ${m.vak.w} x ${m.vak.h}`);
  const u = m.vak.w / 260;
  assert.ok(Math.abs(m.doos.w - 310 * u) < 1, naam + ": de kat is niet 310 bij 260 zeshoek");
  assert.ok(Math.abs(m.vak.left - m.doos.left - 25 * u) < 1, naam + ": de kat staat niet 25 links van de zeshoek");
  assert.ok(Math.abs(m.vak.bottom - m.doos.bottom - 26 * u) < 1, naam + ": de kat staat niet 26 boven de punt");
  assert.ok(m.doos.top < m.vak.top, naam + ": de kat steekt niet boven de zeshoek uit");
  assert.equal(m.anim, 0, naam + ": css-beweging op de kat");
  assert.equal(m.transform, "none", naam + ": de kat in het welkom wordt gespiegeld");
}

for (const reduced of [false, true]) {
  test(`welkom${reduced ? " bij reduced motion" : ""}: het welkombeeld van de kat staat stil in de zeshoek, er wordt geen clip gehaald`, async () => {
    for (const thema of ["light", "dark"]) {
      const { context, page, fouten, verzoeken } = await openWelkom({ reduced, thema });
      const m = await meetWelkom(page);
      const naam = thema + (reduced ? ", reduced motion" : "");
      assert.ok(ALLE.includes(m.kat));
      assert.deepEqual([m.beeld, m.src], ["welkom-stil", MAP + `welkom-${m.kat}-stil.webp`], naam + ": niet het welkombeeld");
      assert.deepEqual([m.w, m.h], ["480", "480"]);
      keurZeshoek(m, naam);
      // het beweegt niet: twee momenten zijn gelijk
      await page.waitForFunction(() => document.querySelector(".welkom-kat").complete);
      const een = await momentopname(page);
      await page.waitForTimeout(700);
      const twee = await momentopname(page);
      assert.ok(een.equals(twee), naam + ": de kat beweegt, na 700 ms een ander beeld");
      await page.locator("body > .welkom").waitFor({ state: "detached", timeout: 6000 });
      const w = await page.evaluate(() => window.__wissels.filter(x => /welkom/.test(x.waar)));
      assert.deepEqual(w, [], naam + ": het beeld van de kat wisselde");
      assert.equal((await page.evaluate(() => window.__urls)).gemaakt.length, 0, naam + ": een object-URL in het welkom");
      assert.deepEqual(verzoeken.filter(p => WELKOMCLIP.test(p) || RONDECLIP.test(p)), [], naam + ": een clip gehaald");
      assert.deepEqual(fouten, []);
      await context.close();
    }
  });
}

test("welkom: wegtikken haalt het meteen weg", async () => {
  const { context, page, fouten } = await openWelkom();
  await page.waitForTimeout(200);
  await page.mouse.click(180, 390);
  await page.locator("body > .welkom").waitFor({ state: "detached", timeout: 1000 });
  assert.equal(await page.locator(".welkom").count(), 0);
  assert.deepEqual(fouten, []);
  await context.close();
});
