"use strict";

/* =========================================================
   FHNW-Modulplanner
   Stored status per module: "" (open) | planned | passed | excluded
   Display phase: a planned module in the current or a past semester
   counts as "running", otherwise (future / no semester) as "planned".
   Excluded modules may have a semester but never count towards the ECTS.

   Challenges & projects: a code is a slot that can be taken once. What it
   stands for changes per semester: offers: [{term: "FS27", topics: [{name, space, level}]}]
   ========================================================= */

const PHASE_ORDER = ["", "excluded", "planned", "running", "passed"];
const STATUS_LABEL = {"": "Offen", planned: "Geplant", running: "Laufend", passed: "Bestanden", excluded: "Ausgeschlossen"};
const LEVEL_LABEL = {basis: "Basis", intermediate: "Intermediate", advanced: "Advanced"};
const BLOCK_LABEL = "Block";
const LS_KEY = "modulplanner.name";
const SPACES_URL = "https://spaces.informatik.fhnw.ch/spaces/";

let catalog = null;          // from catalog.json
let moduleIndex = {};        // id -> {mod, group}
let user = null;             // current name
let data = null;             // {modules: {id: {s,g,sem,note,t}}, credited: n, groupCredits: {groupKey: n}}
let view = "groups";
let filter = "all";
let query = "";
let saveTimer = null;
let dirty = false;
let editingId = null;
let offerTerm = "";          // term whose offer is shown in the challenges card ("" = none)

const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") n.className = v;
        else if (k === "text") n.textContent = v;
        else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
        else if (v !== false && v != null) n.setAttribute(k, v);
    }
    for (const c of children) if (c != null) n.append(c);
    return n;
};

/* ---------- Semester ---------- */
function currentSemester(d = new Date()) {
    const y = d.getFullYear(), m = d.getMonth() + 1;
    if (m >= 8) return `HS ${y}`;      // autumn semester from August
    if (m >= 2) return `FS ${y}`;      // spring semester from February
    return `HS ${y - 1}`;              // January still belongs to HS
}

const DEFAULT_FIRST_SEMESTER = "HS 2024";  // default 1st study semester (per person in the profile)
const MAX_SEMESTERS = 10;

const semKey = (s) => {
    const m = /^(FS|HS) (\d{4})$/.exec(s || "");
    return m ? +m[2] * 2 + (m[1] === "HS" ? 1 : 0) : 99999;
};
const semFromKey = (k) => `${k % 2 ? "HS" : "FS"} ${Math.floor(k / 2)}`;
const isSem = (s) => semKey(s) !== 99999;

const firstSemester = () => (isSem(data?.start) ? data.start : DEFAULT_FIRST_SEMESTER);

// Personal study semester number: first semester = 1, the next = 2, …
const semNo = (s) => semKey(s) - semKey(firstSemester()) + 1;
const semLabel = (s, short = false) => {
    const n = semNo(s);
    if (n < 1) return s;
    return short ? `${s} (${n}. Sem.)` : `${s} · ${n}. Semester`;
};

// The personal study semesters 1–10
function semesterList() {
    const k0 = semKey(firstSemester());
    return Array.from({length: MAX_SEMESTERS}, (_, i) => semFromKey(k0 + i));
}

// Choices for the first semester: HS 2023 up to the next semester
function startSemesterChoices() {
    const list = [];
    for (let k = semKey("HS 2023"); k <= semKey(currentSemester()) + 1; k++) list.push(semFromKey(k));
    return list;
}

// Legacy data: the former "running" status is now "planned" with a semester
function normalizeModules(modules = {}) {
    for (const e of Object.values(modules)) {
        if (e.s !== "running") continue;
        e.s = "planned";
        if (!e.sem) e.sem = currentSemester();
    }
    return modules;
}

/* ---------- Challenges & projects: offers and topics ---------- */
const semOfTerm = (t) => t.replace(/^(FS|HS)(\d\d)$/, "$1 20$2");      // "FS27" -> "FS 2027"
const termOfSem = (s) => (s || "").replace(/^(FS|HS) 20(\d\d)$/, "$1$2");  // "FS 2027" -> "FS27"
const hasOffers = (g) => g.modules.some((m) => m.offers);

// All terms with a recorded offer, latest first
const knownTerms = () => [...new Set(catalog.groups.flatMap((g) => g.modules).flatMap((m) => m.offers || []).map((o) => o.term))]
    .sort((a, b) => semKey(semOfTerm(b)) - semKey(semOfTerm(a)));

const topicsIn = (m, term) => m.offers?.find((o) => o.term === term)?.topics || [];

// Every topic a code has ever stood for, without duplicates
function allTopics(m) {
    const bySpace = new Map();
    for (const t of (m.offers || []).flatMap((o) => o.topics)) if (!bySpace.has(t.space)) bySpace.set(t.space, t);
    if (!bySpace.size && m.offers && m.space) return [{name: m.name, space: m.space, level: m.level}];
    return [...bySpace.values()];
}

// Topics to choose from in a semester; all of them if nothing is recorded for it
function topicChoices(m, sem) {
    const offered = topicsIn(m, termOfSem(sem));
    return offered.length ? offered : allTopics(m);
}

// The topic of an entry: picked by the person, or the only possible one
function chosenTopic(m, e) {
    if (!m.offers) return null;
    const picked = e?.t && allTopics(m).find((t) => t.space === e.t);
    if (picked) return picked;
    const choices = topicChoices(m, e?.sem);
    return choices.length === 1 ? choices[0] : null;
}

// Topics on the tile in the challenges card: the person's own pick, otherwise the offer of the term
function tileTopics(m, e, term) {
    const offered = topicsIn(m, term);
    const own = e.t && (offered.find((t) => t.space === e.t) || allTopics(m).find((t) => t.space === e.t));
    return own && (isTaken(m.id) || !offered.length || offered.includes(own)) ? [own] : offered;
}

const displayName = (m, e) => (m.offers ? chosenTopic(m, e)?.name : m.name) || "";
const isTaken = (id) => ["planned", "passed"].includes(st(id));

// Other variant of the same code (e.g. with a former number of ECTS) that is already taken
function takenVariant(m) {
    const other = catalog.groups.flatMap((g) => g.modules).find((x) => x.variantOf === m.id || x.id === m.variantOf);
    return other && isTaken(other.id) ? other : null;
}

/* ---------- Storage ---------- */
const store = {
    get() {
        try {
            return localStorage.getItem(LS_KEY);
        } catch {
            return null;
        }
    },
    set(v) {
        try {
            v ? localStorage.setItem(LS_KEY, v) : localStorage.removeItem(LS_KEY);
        } catch { /* ignore */
        }
    },
};

async function api(path, opts) {
    const r = await fetch(path, opts);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
}

function setSaveState(text, err = false) {
    const s = $("#saveState");
    s.textContent = text;
    s.classList.toggle("err", err);
}

function scheduleSave() {
    dirty = true;
    setSaveState("Speichere …");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
}

async function save() {
    if (!user || !data) return;
    try {
        await api(`/api/users/${encodeURIComponent(user)}`, {
            method: "PUT",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({modules: data.modules, credited: data.credited || 0, groupCredits: data.groupCredits, ...(data.start ? {start: data.start} : {})}),
        });
        dirty = false;
        setSaveState("Gespeichert ✓");
    } catch (e) {
        setSaveState("Nicht gespeichert – neuer Versuch …", true);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 4000);
    }
}

const fromServer = (d) => ({modules: normalizeModules(d?.modules), credited: d?.credited || 0, groupCredits: {...d?.groupCredits}, start: isSem(d?.start) ? d.start : ""});

/* ---------- Login ---------- */
async function showLogin() {
    user = null;
    data = null;
    $("#app").hidden = true;
    $("#who").hidden = true;
    $("#login").hidden = false;
    history.replaceState(null, "", location.pathname);
    $("#nameInput").value = "";
    $("#nameInput").focus();
    const box = $("#knownUsers");
    box.replaceChildren();
    try {
        const users = (await api("/api/users")) || [];
        for (const u of users) box.append(el("button", {type: "button", class: "chip", text: u.name, onclick: () => login(u.name)}));
    } catch { /* server unreachable - login still possible */
    }
}

async function login(name) {
    name = name.trim().replace(/\s+/g, " ");
    if (!name) return;
    try {
        const d = await api(`/api/users/${encodeURIComponent(name)}`);
        user = d?.name || name;
        data = fromServer(d);
    } catch {
        alert("Server nicht erreichbar.");
        return;
    }
    store.set(user);
    const url = new URL(location.href);
    url.searchParams.set("u", user);
    history.replaceState(null, "", url);
    $("#login").hidden = true;
    $("#app").hidden = false;
    $("#who").hidden = false;
    $("#userName").textContent = user;
    $("#avatar").textContent = user.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
    setSaveState(Object.keys(data.modules).length ? "Gespeichert ✓" : "Neu");
    render();
}

/* ---------- Calculations ---------- */
// Credited ECTS without a module: "frei" is the global amount, the others belong to their group
const creditOf = (g) => +(g.key === "frei" ? data.credited : data.groupCredits[g.key]) || 0;
const parseCredit = (v) => Math.max(0, Math.min(180, parseInt(v, 10) || 0));
const st = (id) => data.modules[id]?.s || "";
// Display phase: "" | planned (future / no semester) | running (current or past semester) | passed | excluded
const phaseOf = (e) => e?.s === "planned" && e.sem && semKey(e.sem) <= semKey(currentSemester()) ? "running" : e?.s || "";
const phase = (id) => phaseOf(data.modules[id]);
const numGrade = (g) => {
    const n = parseFloat(String(g || "").replace(",", "."));
    return n >= 1 && n <= 6 ? n : null;
};

function totals() {
    const t = {passed: 0, running: 0, planned: 0, excluded: 0, count: 0, gSum: 0, gEcts: 0, gN: 0, gPlain: 0};
    for (const g of catalog.groups) for (const m of g.modules) {
        const s = phase(m.id);
        if (!s) continue;
        t[s] += m.ects;
        if (s === "passed") {
            t.count++;
            const n = numGrade(data.modules[m.id].g);
            if (n != null) {
                t.gSum += n * m.ects;
                t.gEcts += m.ects;
                t.gPlain += n;
                t.gN++;
            }
        }
    }
    for (const g of catalog.groups) t.passed += creditOf(g);
    return t;
}

function groupTotals(g) {
    const t = {passed: 0, running: 0, planned: 0, excluded: 0};
    for (const m of g.modules) {
        const s = phase(m.id);
        if (s) t[s] += m.ects;
    }
    t.passed += creditOf(g);
    return t;
}

function barEl(t, total) {
    const bar = el("div", {class: "bar"});
    const denom = Math.max(total, t.passed + t.running + t.planned, 1);
    for (const k of ["passed", "running", "planned"]) {
        if (t[k] > 0) bar.append(el("span", {class: k, style: `width:${(t[k] / denom) * 100}%`, title: `${STATUS_LABEL[k]}: ${t[k]} ECTS`}));
    }
    return bar;
}

/* ---------- Rendering ---------- */
function matches(m) {
    const s = st(m.id);
    if (filter === "marked" && !s) return false;
    if (filter === "open" && s) return false;
    if (query) {
        const note = (data.modules[m.id]?.note || "").toLowerCase();
        const name = [m.name, ...allTopics(m).map((t) => t.name)].filter(Boolean).join(" ").toLowerCase();
        if (!m.code.toLowerCase().includes(query) && !name.includes(query) && !note.includes(query)) return false;
    }
    return true;
}

const spaceLink = (slug, name) => el("a", {
    class: "space-link", href: SPACES_URL + encodeURIComponent(slug), target: "_blank", rel: "noopener",
    title: `Space öffnen: ${name}`, "aria-label": `${name}: Space auf Spaces öffnen`, text: "↗",
});

// Space of the module, or of the chosen topic for challenges and projects
function spaceLinks(m, e) {
    const slug = m.offers ? chosenTopic(m, e)?.space : m.space;
    return slug ? el("span", {class: "space-links"}, spaceLink(slug, displayName(m, e) || m.code)) : null;
}

function tileEl(m, {showGroup = false} = {}) {
    const e = data.modules[m.id] || {};
    const s = phaseOf(e);
    const bits = [`${m.ects} ECTS`];
    const name = displayName(m, e);
    const level = m.offers ? chosenTopic(m, e)?.level : m.level;
    if (level) bits.push(LEVEL_LABEL[level]);
    if (m.block) bits.push(BLOCK_LABEL);
    if (showGroup) bits.unshift(moduleIndex[m.id].group.name.split(/[ -]/)[0]);
    else if (s && s !== "passed" && e.sem) bits.push(e.sem.replace(/ 20(\d\d)$/, "$1"));
    // Wrap only between items: spaces inside an item and before "·" are non-breaking
    const metaText = bits.map((b) => b.replace(/ /g, "\u00a0")).join("\u00a0· ");
    const codeLine = el("span", {class: "code-line"}, el("span", {class: "code", text: m.code}));
    if (s === "passed" && e.g) codeLine.append(el("b", {class: "grade", text: e.g}));
    const label = name ? `${m.code} – ${name}` : m.code;

    return el("div", {class: `tile ${s}${level ? ` lvl-${level}` : ""}${e.note ? " has-note" : ""}`, "data-id": m.id},
        el("button", {
            class: "main", type: "button",
            title: `${label}\n${STATUS_LABEL[s]}${e.sem ? ` (${e.sem})` : ""}${e.note ? `\n${e.note}` : ""}\nTippen: Details bearbeiten`,
            "aria-label": `${label}, ${m.ects} ECTS, ${STATUS_LABEL[s]} – bearbeiten`,
            onclick: () => openModule(m.id),
        }, codeLine, name ? el("span", {class: "name", text: name}) : null, el("span", {class: "meta", text: metaText})),
        spaceLinks(m, e),
    );
}

// Tile of a challenge/project code: code and ECTS, plus topics and levels once there are any to show
function slotEl(m, term) {
    const e = data.modules[m.id] || {};
    const s = phaseOf(e);
    const topics = tileTopics(m, e, term);
    const taken = isTaken(m.id) ? null : takenVariant(m);

    // One common level tints the whole tile, different levels tint their own topic
    const mixed = new Set(topics.map((t) => t.level)).size > 1;
    const level = mixed ? null : topics[0]?.level;
    const bits = [`${m.ects} ECTS`];
    if (level) bits.push(LEVEL_LABEL[level]);
    if (m.block && topics.length) bits.push(BLOCK_LABEL);
    const state = taken ? `Belegt mit ${taken.ects} ECTS` : s && [STATUS_LABEL[s], termOfSem(e.sem)].filter(Boolean).join(" ");
    const label = [m.code, topics.map((t) => t.name).join(", ")].filter(Boolean).join(" – ");

    return el("div", {class: `tile slot ${s}${level ? ` lvl-${level}` : ""}${e.note ? " has-note" : ""}${taken ? " locked" : ""}`, "data-id": m.id},
        el("div", {class: "code-line"},
            el("button", {
                class: "code", type: "button", text: m.code, title: e.note || null, onclick: () => openModule(m.id),
                "aria-label": `${label}, ${m.ects} ECTS, ${state || STATUS_LABEL[""]} – bearbeiten`,
            }),
            state ? el("span", {class: "state"}, state, s === "passed" && e.g ? el("b", {class: "grade", text: e.g}) : null) : null),
        ...topics.map((t) => el("div", {class: `topic${mixed && t.level ? ` lvl-${t.level}` : ""}`},
            el("span", {text: mixed && t.level ? `${t.name} · ${LEVEL_LABEL[t.level]}` : t.name}), spaceLink(t.space, t.name))),
        el("span", {class: "meta", text: bits.join(" · ")}),
    );
}

// Always all challenges and projects; the selected term adds its topics
function slotsEl(g, mods) {
    const box = el("div", {class: `offer${offerTerm ? " with-topics" : ""}`});
    const sel = el("select", {}, el("option", {value: "", text: "Kein Semester"}), ...knownTerms().map((t) => el("option", {value: t, text: t})));
    sel.value = offerTerm;
    sel.addEventListener("change", () => {
        offerTerm = sel.value;
        renderGroups();
        $(".offer-term select").focus();
    });
    box.append(el("label", {class: "offer-term"}, "Angebot anzeigen", sel));

    for (const [title, project] of [["Challenges", false], ["Projekte", true]]) {
        const list = mods.filter((m) => (m.kind === "project") === project);
        if (list.length) box.append(el("h3", {text: title}), el("div", {class: "slots"}, ...list.map((m) => slotEl(m, offerTerm))));
    }
    return box;
}

function renderSummary() {
    const ci = $("#creditInput");
    if (document.activeElement !== ci) ci.value = data.credited || 0;
    const t = totals();
    const total = catalog.totalEcts;
    $("#sumPassed").textContent = t.passed;
    $("#sumTotal").textContent = total;
    $("#lgPassed").textContent = t.passed;
    $("#lgRunning").textContent = t.running;
    $("#lgPlanned").textContent = t.planned;
    $("#lgExcluded").textContent = t.excluded;
    $("#lgOpen").textContent = Math.max(0, total - t.passed - t.running - t.planned);
    // Same as Studenthub: unweighted average; ECTS-weighted as tooltip
    $("#avg").textContent = t.gN ? (t.gPlain / t.gN).toFixed(2) : "–";
    $("#avg").title = t.gEcts ? `ECTS-gewichtet: ${(t.gSum / t.gEcts).toFixed(2)} · ${t.gN} benotete Module` : "";
    $("#countPassed").textContent = t.count;
    $("#totalBar").replaceWith(Object.assign(barEl(t, total), {id: "totalBar"}));
    $("#totalBar").classList.add("big-bar");
}

const groupDone = (g) => g.required > 0 && groupTotals(g).passed >= g.required;

// Name, progress bar and summary of a group card
function groupTopEl(g) {
    const t = groupTotals(g);
    const sub = [];
    if (t.running) sub.push(`${t.running} laufend`);
    if (t.planned) sub.push(`${t.planned} geplant`);
    if (g.required && t.passed + t.running + t.planned < g.required) sub.push(`noch ${g.required - t.passed - t.running - t.planned} offen`);
    return el("div", {class: "g-top"},
        el("div", {class: "g-head"},
            el("h2", {text: g.name}),
            el("span", {class: "g-ects"}, el("b", {text: t.passed}), ` / ${g.required} ECTS`, groupDone(g) ? el("span", {class: "ok", text: "✓"}) : null),
        ),
        barEl(t, g.required),
        el("div", {class: "g-sub", text: sub.join(" · ")}),
    );
}

function groupCreditEl(g) {
    const input = el("input", {type: "number", min: 0, max: 180, step: 1, inputmode: "numeric", value: creditOf(g), "aria-label": `${g.name}: freie Credits`});
    input.addEventListener("change", () => {
        const n = parseCredit(input.value);
        input.value = n;
        if (n) data.groupCredits[g.key] = n; else delete data.groupCredits[g.key];
        scheduleSave();
        // Update in place: a full render would swallow the click or focus change that ended the input
        renderSummary();
        const card = input.closest(".group");
        card.querySelector(".g-top").replaceWith(groupTopEl(g));
        card.classList.toggle("done", groupDone(g));
    });
    return el("label", {class: "credit-row", title: "Angerechnete ECTS für diese Modulgruppe"}, "Freie Credits", input, "ECTS");
}

function renderGroups() {
    const root = $("#groupsView");
    root.replaceChildren();
    for (const g of catalog.groups) {
        if (g.key === "frei") continue;  // credited ECTS are entered in the toolbar
        const mods = g.modules.filter(matches);
        if (!mods.length && (query || filter !== "all")) continue;

        const card = el("article", {class: `group${g.modules.length > 16 ? " wide" : ""}${groupDone(g) ? " done" : ""}`}, groupTopEl(g));

        if (mods.length && hasOffers(g)) {
            card.append(slotsEl(g, mods));
        } else if (mods.length) {
            const tiles = el("div", {class: "tiles"});
            for (const m of mods) tiles.append(tileEl(m));
            card.append(tiles);
        } else {
            card.append(el("p", {class: "empty-group", text: "Keine Treffer."}));
        }
        card.append(groupCreditEl(g));
        root.append(card);
    }
}

function renderPlan() {
    const root = $("#planView");
    root.replaceChildren();
    const cur = currentSemester();
    const buckets = new Map();
    for (const s of semesterList()) buckets.set(s, []);
    for (const g of catalog.groups) for (const m of g.modules) {
        const e = data.modules[m.id];
        if (!e?.s || !matches(m)) continue;
        const k = isSem(e.sem) ? e.sem : "";
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(m);
    }
    const order = [...buckets.keys()].sort((a, b) => semKey(a) - semKey(b));  // "" (no semester) sorts last
    let any = false;
    for (const sem of order) {
        const mods = buckets.get(sem);
        if (!mods.length && sem !== cur) continue;
        any = true;
        const t = {passed: 0, running: 0, planned: 0, excluded: 0};
        for (const m of mods) t[phase(m.id)] += m.ects;
        const sum = t.passed + t.running + t.planned;
        const sub = Object.entries(t).filter(([, v]) => v).map(([k, v]) => `${v} ${STATUS_LABEL[k].toLowerCase()}`);
        mods.sort((a, b) => PHASE_ORDER.indexOf(phase(b.id)) - PHASE_ORDER.indexOf(phase(a.id)) || a.code.localeCompare(b.code));
        const tiles = el("div", {class: "tiles"});
        for (const m of mods) tiles.append(tileEl(m, {showGroup: true}));
        root.append(el("article", {class: `sem${sem === cur ? " current" : ""}`},
            el("h2", {}, sem ? `${semLabel(sem)}${sem === cur ? " · aktuell" : ""}` : "Ohne Semester", el("small", {text: `${sum} ECTS`})),
            barEl(t, Math.max(sum, 30)),
            el("div", {class: "g-sub", text: sub.join(" · ") || "Noch nichts eingetragen"}),
            mods.length ? tiles : null,
        ));
    }
    if (!any) root.append(el("p", {class: "muted", text: "Noch keine Module markiert."}));
}

function render() {
    renderSummary();
    $("#groupsView").hidden = view !== "groups";
    $("#planView").hidden = view !== "plan";
    if (view === "groups") renderGroups(); else renderPlan();
}

/* ---------- Actions ---------- */
function openModule(id) {
    editingId = id;
    const {mod, group} = moduleIndex[id];
    const e = data.modules[id] || {};
    const topics = allTopics(mod);
    const name = mod.name || (topics.length === 1 ? topics[0].name : "");
    const level = topics.length === 1 ? topics[0].level : mod.level;
    $("#mdCode").textContent = name || mod.code;
    $("#mdMeta").textContent = [name ? mod.code : null, group.name, `${mod.ects} ECTS`, LEVEL_LABEL[level], mod.block ? BLOCK_LABEL : null, mod.variantOf ? "frühere Variante" : null].filter(Boolean).join(" · ");
    const sel = $("#mdSem");
    const sems = semesterList();
    if (isSem(e.sem) && !sems.includes(e.sem)) sems.push(e.sem);
    sems.sort((a, b) => semKey(a) - semKey(b));
    sel.replaceChildren(el("option", {value: "", text: "–"}), ...sems.map((s) => el("option", {value: s, text: semLabel(s, true)})));
    sel.value = e.sem || "";
    $("#mdGrade").value = e.g || "";
    $("#mdNote").value = e.note || "";
    // A code can be taken once: block the status while another variant has it
    const taken = takenVariant(mod);
    for (const b of $("#mdStatus").children) b.disabled = !!taken && ["planned", "passed"].includes(b.dataset.s) && b.dataset.s !== e.s;
    markStatusPick(e.s || "");
    updateTopicPick(e.t || "");
    $("#modDialog").showModal();
}

// Topics and hint depend on the selected semester
function updateTopicPick(value = $("#mdTopic").value) {
    const {mod} = moduleIndex[editingId];
    const sem = $("#mdSem").value;
    const choices = mod.offers ? topicChoices(mod, sem) : [];
    const sel = $("#mdTopic");
    sel.replaceChildren(
        ...(choices.length > 1 ? [el("option", {value: "", text: "Noch offen"})] : []),
        ...choices.map((t) => el("option", {value: t.space, text: t.level ? `${t.name} (${LEVEL_LABEL[t.level]})` : t.name})));
    sel.value = choices.some((t) => t.space === value) ? value : choices.length === 1 ? choices[0].space : "";
    $("#mdTopicWrap").hidden = choices.length < 2;

    // Spaces of the topics, also to compare them before choosing one
    const spaces = [...(mod.info ? [{name: "Allgemeine Informationen", space: mod.info}] : []), ...choices];
    $("#mdSpaces").replaceChildren(...spaces.map((t) => el("li", {}, el("a", {
        href: SPACES_URL + encodeURIComponent(t.space), target: "_blank", rel: "noopener", text: `${t.name} ↗`,
    }))));
    $("#mdSpaces").hidden = !spaces.length;

    const hints = [];
    const taken = takenVariant(mod);
    if (taken) hints.push(`${mod.code} ist bereits mit ${taken.ects} ECTS belegt und zählt nur einmal.`);
    const term = termOfSem(sem);
    if (mod.offers && term && !mod.variantOf) {
        if (!knownTerms().includes(term)) hints.push(semKey(sem) > semKey(currentSemester()) ? `Das Angebot ${term} ist noch nicht bekannt.` : `Das Angebot ${term} ist nicht erfasst.`);
        else if (!topicsIn(mod, term).length) hints.push(`${mod.code} ist im ${term} nicht im Angebot.`);
    }
    $("#mdHint").textContent = hints.join(" ");
    $("#mdHint").hidden = !hints.length;
}

function markStatusPick(s) {
    for (const b of $("#mdStatus").children) b.classList.toggle("active", b.dataset.s === s);
    $("#mdGradeWrap").style.visibility = s === "passed" ? "visible" : "hidden";
}

function commitModule() {
    if (!editingId) return;
    const s = $("#mdStatus .active")?.dataset.s || "";
    const e = {};
    if (s) e.s = s;
    const sem = $("#mdSem").value;
    if (sem) e.sem = sem;
    const g = $("#mdGrade").value.trim().replace(",", ".");
    if (g && s === "passed") e.g = g;
    const note = $("#mdNote").value.trim();
    if (note) e.note = note;
    const topic = $("#mdTopic").value;
    if (topic && (s === "planned" || s === "passed" || !$("#mdTopicWrap").hidden)) e.t = topic;
    if (Object.keys(e).length) data.modules[editingId] = e; else delete data.modules[editingId];
    editingId = null;
    scheduleSave();
    render();
}

/* ---------- Profile ---------- */
function toggleProfile(open = $("#profilePanel").hidden) {
    $("#profilePanel").hidden = !open;
    $("#profileBtn").setAttribute("aria-expanded", String(open));
    if (!open) return;
    const sel = $("#pfStart");
    sel.replaceChildren(...startSemesterChoices().map((s) => el("option", {value: s, text: s})));
    if (![...sel.options].some((o) => o.value === firstSemester())) sel.append(el("option", {value: firstSemester(), text: firstSemester()}));
    sel.value = firstSemester();
}

/* ---------- Import from Studenthub ---------- */
function readModuleEl(node) {
    // Older Studenthub versions had the code as a direct text node of the module
    const text = node.querySelector(".module-label-text") ||
        [...node.childNodes].find((c) => c.nodeType === 3 && c.textContent.trim());
    const code = text ? text.textContent.trim() : "";
    const grade = node.querySelector(".grade-attribute")?.textContent.trim() || "";
    const ects = parseInt(node.querySelector(".ects-attribute")?.textContent, 10);
    const c = node.classList;
    const s = c.contains("isPassed") ? "passed" : c.contains("isRunning") ? "running" : c.contains("isFailed") ? "failed" : "";
    return {code, grade, ects, s};
}

// ECTS credited to whole groups as {groupKey: n}; individually credited modules are already in the Modulteppich
function readCredited(doc) {
    const byGroup = {};
    for (const n of doc.querySelectorAll("app-angerechnet-timeline .timeline-module")) {
        const r = readModuleEl(n);
        const g = catalog.groups.find((x) => x.name === r.code);
        if (g && r.ects) byGroup[g.key] = (byGroup[g.key] || 0) + r.ects;
    }
    if (Object.keys(byGroup).length) return byGroup;
    const m = /(\d+)\s*ECTS aus Gruppenanrechnung/.exec(doc.body.textContent);  // older Studenthub versions
    return m ? {frei: +m[1]} : null;  // total only, no group given
}

function parseStudenthub(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const titles = doc.querySelectorAll("app-modulteppich .module-group-title");
    if (!titles.length) throw new Error("Keine Module gefunden. Bitte die vollständige Seite (nicht nur den Quelltext) speichern oder das outerHTML kopieren.");

    // Semesters from the timeline (newest semester on top)
    const semOf = {};
    for (const sem of doc.querySelectorAll("app-timeline app-semester")) {
        const m = /(Herbst|Frühlings)semester\s+(\d{4})/.exec(sem.textContent);
        if (!m) continue;
        const label = `${m[1] === "Herbst" ? "HS" : "FS"} ${m[2]}`;
        for (const n of sem.querySelectorAll(".timeline-module")) {
            const r = readModuleEl(n);
            const k = `${r.code}|${r.ects}`;
            if (!semOf[k] && (r.s === "passed" || r.s === "running")) semOf[k] = label;
        }
    }

    const found = [];
    const unknown = [];
    for (const t of titles) {
        const gName = t.textContent.trim();
        const group = catalog.groups.find((g) => g.name === gName);
        const box = t.closest(".module-group");
        for (const n of box.querySelectorAll(".modulteppich-module")) {
            const r = readModuleEl(n);
            if (r.s !== "passed" && r.s !== "running") continue;
            const id = group && `${group.key}/${r.code}/${r.ects}`;
            if (id && moduleIndex[id]) found.push({id, ...r, sem: semOf[`${r.code}|${r.ects}`]});
            else unknown.push(r.code);
        }
    }
    if (!found.length) throw new Error("Keine bestandenen oder laufenden Module erkannt. Bitte prüfen, ob in Studenthub die Filter „Modul Status“ und „Credits“ aktiv sind. Falls ja, hat sich vermutlich der Aufbau der Seite geändert.");
    return {found, unknown, credited: readCredited(doc)};
}

async function runImport() {
    const msg = $("#importMsg");
    msg.className = "import-msg";
    let html = $("#importText").value;
    const file = $("#importFile").files[0];
    if (!html.trim() && file) html = await file.text();
    if (!html.trim()) {
        msg.textContent = "Bitte zuerst eine Datei wählen oder HTML einfügen.";
        msg.classList.add("err");
        return;
    }
    try {
        const r = parseStudenthub(html);
        let p = 0, run = 0;
        const replaced = [];
        for (const f of r.found) {
            const prev = data.modules[f.id] || {};
            const e = {...prev, s: f.s === "running" ? "planned" : f.s};
            if (f.sem) e.sem = f.sem;
            else if (f.s === "running") e.sem = currentSemester();
            if (f.s === "passed" && f.grade) e.g = f.grade;
            data.modules[f.id] = e;
            // Studenthub decides which variant of a code counts
            const other = takenVariant(moduleIndex[f.id].mod);
            if (other && !r.found.some((x) => x.id === other.id)) {
                delete data.modules[other.id];
                replaced.push(`${other.code} (${other.ects} ECTS)`);
            }
            f.s === "passed" ? p++ : run++;
        }
        if (r.credited) {
            // Replaces global and group credits together, otherwise they would count twice
            const {frei = 0, ...groupCredits} = r.credited;
            data.credited = frei;
            data.groupCredits = groupCredits;
        }
        scheduleSave();
        render();
        msg.classList.add("ok");
        msg.textContent = `Übernommen: ${p} bestanden, ${run} laufend` +
            (r.credited ? `, ${Object.values(r.credited).reduce((a, b) => a + b, 0)} ECTS angerechnet` : "") + "." +
            (replaced.length ? ` Ersetzt: ${replaced.join(", ")}.` : "") +
            (r.unknown.length ? ` Nicht im Katalog: ${r.unknown.join(", ")}.` : "");
    } catch (e) {
        msg.classList.add("err");
        msg.textContent = e.message;
    }
}

/* ---------- Start ---------- */
async function init() {
    catalog = await (await fetch("catalog.json")).json();
    for (const g of catalog.groups) for (const m of g.modules) moduleIndex[m.id] = {mod: m, group: g};
    $("#studiengang").textContent = catalog.studiengang;

    $("#loginForm").addEventListener("submit", (e) => {
        e.preventDefault();
        login($("#nameInput").value);
    });
    $("#profileBtn").addEventListener("click", () => toggleProfile());
    // Close the profile panel on a click outside or Escape
    document.addEventListener("click", (e) => {
        if (!$("#profilePanel").hidden && !e.target.closest("#profilePanel, #profileBtn")) toggleProfile(false);
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !$("#profilePanel").hidden) {
            toggleProfile(false);
            $("#profileBtn").focus();
        }
    });
    $("#pfStart").addEventListener("change", (e) => {
        data.start = e.target.value;
        scheduleSave();
        render();
    });
    $("#switchUser").addEventListener("click", async () => {
        toggleProfile(false);
        if (dirty) {
            clearTimeout(saveTimer);
            await save();
        }
        store.set(null);
        showLogin();
    });

    for (const b of document.querySelectorAll(".tab")) b.addEventListener("click", () => {
        view = b.dataset.view;
        document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
        render();
    });
    for (const b of document.querySelectorAll("#filter button")) b.addEventListener("click", () => {
        filter = b.dataset.f;
        document.querySelectorAll("#filter button").forEach((x) => x.classList.toggle("active", x === b));
        render();
    });
    $("#search").addEventListener("input", (e) => {
        query = e.target.value.trim().toLowerCase();
        render();
    });

    for (const b of $("#mdStatus").children) b.addEventListener("click", () => markStatusPick(b.dataset.s));
    $("#mdSem").addEventListener("change", () => updateTopicPick());
    $("#modForm").addEventListener("submit", (e) => {
        if (e.submitter?.value === "ok") commitModule();
    });
    $("#modDialog").addEventListener("close", () => {
        editingId = null;
    });

    $("#helpBtn").addEventListener("click", (e) => {
        const open = $("#helpList").hidden;
        $("#helpList").hidden = !open;
        e.currentTarget.setAttribute("aria-expanded", String(open));
    });

    $("#creditInput").addEventListener("change", (e) => {
        data.credited = parseCredit(e.target.value);
        e.target.value = data.credited;
        scheduleSave();
        render();
    });

    $("#importBtn").addEventListener("click", () => {
        toggleProfile(false);
        $("#importMsg").textContent = "";
        $("#importText").value = "";
        $("#importFile").value = "";
        $("#importDialog").showModal();
    });
    $("#importRun").addEventListener("click", runImport);
    for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

    // Reload data when returning to the tab (e.g. changed on the phone)
    document.addEventListener("visibilitychange", async () => {
        if (document.visibilityState !== "visible" || !user || dirty || $("#modDialog").open) return;
        try {
            const d = await api(`/api/users/${encodeURIComponent(user)}`);
            if (d) {
                data = fromServer(d);
                render();
            }
        } catch { /* offline */
        }
    });
    window.addEventListener("beforeunload", (e) => {
        if (dirty) {
            save();
            e.preventDefault();
        }
    });

    api("/api/version").then((v) => {
        if (v) $("#version").textContent = `Modulplanner · Version ${v.version}`;
    }).catch(() => {
    });

    const fromUrl = new URLSearchParams(location.search).get("u");
    const name = fromUrl || store.get();
    if (name) login(name); else showLogin();
}

init();
