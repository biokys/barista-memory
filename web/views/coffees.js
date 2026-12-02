import { t } from "../lib/i18n.js";
import { api } from "../lib/api.js";
import { fmt, toast } from "../lib/fmt.js";
import { shotRow } from "./history.js";
import { scatterChart } from "../lib/charts.js";
import { esc } from "../lib/assistant.js";

/**
 * Coffees as identities: the list, and one coffee with its details, targets,
 * periods and shots. The grinding screen picks from this list; a bean typed
 * there as text lands here too.
 */

const FIELDS = [
  ["name", "text"], ["roaster", "text"], ["origin", "text"], ["process", "text"], ["roast_level", "text"],
  ["bag_g", "number"], ["target_time_min_s", "number"], ["target_time_max_s", "number"], ["target_ratio", "number"],
];

/** Roast levels and processes as stored; the labels come from the dictionary. */
const ROAST_LEVELS = ["light", "medium_light", "medium", "medium_dark", "dark"];
const PROCESSES = ["washed", "natural", "honey", "anaerobic", "other"];

function roastLabel(level) {
  return level ? (ROAST_LEVELS.includes(level) ? t("coffees.roast." + level) : level) : null;
}
function processLabel(process) {
  return process ? (PROCESSES.includes(process) ? t("coffees.process_of." + process) : process) : null;
}

/**
 * A select over known keys. A value typed before the select existed, or by
 * the MCP, stays as its own option rather than silently changing on save.
 */
function keyedSelect(name, keys, value, labelOf) {
  const options = keys.includes(value) || !value ? keys : [value, ...keys];
  return `<div class="field"><label>${t("coffees." + name)}</label><select name="${name}"><option value="">–</option>${options.map((k) => `<option value="${k}" ${k === value ? "selected" : ""}>${labelOf(k)}</option>`).join("")}</select></div>`;
}

/**
 * The coffee form. `compact` (the new-coffee card) shows only the name and
 * roaster beside the button and folds the rest under "more": a coffee is
 * usually added with just those, and the details come later on its page.
 * The folded fields stay in the form, so readForm reads them either way.
 */
function form(c = {}, submitLabel, { compact = false } = {}) {
  const input = (name, type) => `<div class="field"><label>${t("coffees." + name)}</label><input name="${name}" type="${type}" ${type === "number" ? 'step="0.1" min="0"' : ""} value="${esc(c[name] ?? "")}" ${name === "name" ? "required" : ""}${name === "roaster" ? ' autocomplete="off"' : ""}></div>`;
  const rest = `
      <div class="grid cols-3">${input("origin", "text")}${keyedSelect("process", PROCESSES, c.process, processLabel)}${keyedSelect("roast_level", ROAST_LEVELS, c.roast_level, roastLabel)}</div>
      <div class="grid cols-3">${input("bag_g", "number")}${input("target_time_min_s", "number")}${input("target_time_max_s", "number")}</div>
      <div class="grid cols-2">${input("target_ratio", "number")}<div class="field"><label>${t("coffees.note")}</label><input name="note" value="${esc(c.note ?? "")}"></div></div>
      <p class="faint small">${t("coffees.targets_hint")}</p>`;
  const button = `<button class="btn primary" type="submit">${submitLabel}</button>`;
  if (compact) return `
    <form class="form" id="cf">
      <div class="coffee-new-basic">${input("name", "text")}${input("roaster", "text")}${button}</div>
      <details class="coffee-new-more"><summary>${t("coffees.more")}</summary><div class="form">${rest}</div></details>
    </form>`;
  return `
    <form class="form" id="cf">
      <div class="grid cols-2">${input("name", "text")}${input("roaster", "text")}</div>
      ${rest}
      <div class="row">${button}</div>
    </form>`;
}

/** Each roaster once, case and apostrophe style aside, the most used spelling first. */
function knownRoasters(coffees) {
  const byKey = new Map();
  for (const c of coffees) {
    const r = c.roaster?.trim();
    if (!r) continue;
    // ’ and ' are one key: a phone keyboard types one, a desktop the other.
    const key = r.toLocaleLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ");
    const entry = byKey.get(key) ?? { name: r, n: 0 };
    entry.n += 1;
    byKey.set(key, entry);
  }
  return [...byKey.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((e) => e.name);
}

/**
 * Roasters typed before, offered under the roaster field as it is typed: a
 * coffee's identity is name + roaster, so a second spelling makes a second
 * coffee. Not a <datalist>: the desktop app's browser pane and the kiosk's
 * WPE never draw its popup, so it looked like nothing happened.
 */
function suggestRoasters(input, roasters) {
  if (!input || !roasters.length) return;
  const field = input.closest(".field");
  field.classList.add("has-suggest");
  const box = document.createElement("div");
  box.className = "suggest";
  box.hidden = true;
  field.append(box);
  let items = [];
  let active = -1;
  const norm = (v) => v.toLocaleLowerCase().replace(/[’‘`]/g, "'");
  const close = () => { box.hidden = true; active = -1; };
  const render = () => {
    const q = norm(input.value.trim());
    items = roasters.filter((r) => norm(r).includes(q) && norm(r) !== q).slice(0, 8);
    if (!items.length) return close();
    box.innerHTML = items.map((r, i) => `<button type="button" class="${i === active ? "on" : ""}" data-i="${i}">${esc(r)}</button>`).join("");
    box.hidden = false;
  };
  const pick = (i) => { input.value = items[i]; close(); };
  input.addEventListener("focus", render);
  input.addEventListener("input", () => { active = -1; render(); });
  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      render();
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") close();
  });
  // pointerdown, not click: a click lands after the input's blur closed the list.
  box.addEventListener("pointerdown", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    e.preventDefault();
    pick(Number(b.dataset.i));
  });
  input.addEventListener("blur", close);
}

function readForm(f) {
  const out = {};
  for (const [name, type] of FIELDS) {
    const v = f[name].value.trim();
    out[name] = v === "" ? null : type === "number" ? Number(v) : v;
  }
  out.note = f.note.value.trim() || null;
  return out;
}

async function submitCoffee(f, save) {
  try {
    await save(readForm(f));
    toast(t("coffees.saved"));
    return true;
  } catch (err) {
    toast(err.message === "COFFEE_EXISTS" || /already exists/.test(err.message) ? t("coffees.exists") : err.message, "bad");
    return false;
  }
}

async function renderList(view) {
  const { coffees } = await api.coffees(true);
  const active = coffees.filter((c) => !c.archived);
  const archived = coffees.filter((c) => c.archived);
  const row = (c) => `
    <a class="shot-row no-spark" href="#/coffees/${c.id}">
      <div class="main">
        <div class="title"><b>${esc(c.name)}</b>${c.in_use ? `<span class="pill accent">${t("coffees.in_use")}</span>` : ""}${c.archived ? `<span class="pill">${t("coffees.archived")}</span>` : ""}</div>
        ${c.roaster ? `<div class="muted" style="font-size:.9rem;margin-top:1px">${esc(c.roaster)}</div>` : ""}
        <div class="meta">${[c.origin, processLabel(c.process), roastLabel(c.roast_level)].filter(Boolean).join(" · ") || "&nbsp;"}</div>
      </div>
      <div class="nums num">
        <span><b>${esc(c.last_grind ?? "–")}</b><i>${t("now.grind")}</i></span>
        <span><b>${c.shots}</b><i>${t("coffees.shots")}</i></span>
        <span><b>${c.avg_seconds ?? "–"} s</b><i>${t("shot.time")}</i></span>
        <span><b>${fmt.ratio(c.avg_ratio)}</b><i>${t("shot.ratio")}</i></span>
        <span><b>${c.avg_rating ?? "–"}</b><i>${t("coffees.rating")}</i></span>
        <span><b>${c.last_at ? fmt.date(c.last_at) : "–"}</b><i>${t("coffees.last")}</i></span>
      </div>
    </a>`;
  view.innerHTML = `
    <h1>${t("coffees.title")}</h1>
    <section class="card">
      <div class="card-head"><h2>${t("coffees.new")}</h2></div>
      ${form({}, t("coffees.save"), { compact: true })}
    </section>
    <section class="card">
      <div class="card-head"><h2>${t("coffees.list")}</h2></div>
      <div class="list">${active.length ? active.map(row).join("") : `<p class="empty">${t("coffees.empty")}</p>`}</div>
      ${archived.length ? `<details style="margin-top:12px"><summary class="muted small">${t("coffees.archived")} (${archived.length})</summary><div class="list">${archived.map(row).join("")}</div></details>` : ""}
    </section>`;
  const f = view.querySelector("#cf");
  suggestRoasters(f.roaster, knownRoasters(coffees));
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (await submitCoffee(f, (input) => api.createCoffee(input))) renderList(view);
  };
}

async function renderDetail(view, id) {
  let data;
  try {
    data = await api.coffee(id);
  } catch {
    view.innerHTML = `<div class="card" style="text-align:center;padding:48px 24px"><h1>${t("coffees.missing")}</h1><p style="margin-top:20px"><a class="btn" href="#/coffees">${t("coffees.title")}</a></p></div>`;
    return;
  }
  const { coffee: c, shots, setups, aging, bags } = data;
  const [{ suggestion: sug }, { coffees: all }] = await Promise.all([api.suggestion(id), api.coffees(true)]);
  const roasters = knownRoasters(all);
  const suggestionLine = sug.source === "none" ? "" : `<p class="small muted" style="margin:-4px 0 14px">${t("dialin.start", { grind: sug.grind_setting ?? "?", dose: sug.dose_g ?? "?" })} <span class="faint">${t("dialin.source." + sug.source, { coffee: sug.from_coffee ?? "" })}${sug.seconds != null ? ` · ${sug.seconds} s · ${fmt.ratio(sug.ratio)}${sug.rating != null ? " · ★ " + sug.rating : ""}` : ""}</span></p>`;
  const bagRow = (b) => `<tr class="${b.current ? "current" : ""}">
    <td>${b.roast_date ?? "–"}${b.current ? ` <span class="pill accent">${t("coffees.in_use")}</span>` : ""}</td>
    <td class="r num">${fmt.date(b.opened_at)}</td>
    <td class="r num">${b.shots}</td>
    <td class="r num">${b.used_g ?? "–"} g</td>
    <td class="r num">${b.remaining_g != null ? b.remaining_g + " g" : "–"}</td>
    <td class="r num">${b.g_per_day != null ? b.g_per_day + " g" : "–"}</td>
    <td class="r num">${b.days_left != null ? t("coffees.days", { n: b.days_left }) : "–"}</td>
  </tr>`;
  const targets = c.target_time_min_s || c.target_time_max_s || c.target_ratio
    ? `${c.target_time_min_s ?? "?"}–${c.target_time_max_s ?? "?"} s${c.target_ratio ? ` · 1:${c.target_ratio}` : ""}`
    : t("coffees.no_targets");
  view.innerHTML = `
    <div class="row spread">
      <div>
        <h1>${c.name}</h1>
        <p class="muted">${[c.roaster, c.origin, processLabel(c.process), roastLabel(c.roast_level)].filter(Boolean).join(" · ")}</p>
      </div>
      <div class="row">
        ${c.in_use ? `<span class="pill accent">${t("coffees.in_use")}</span>` : ""}
        <button class="btn sm ghost" id="archive">${c.archived ? t("coffees.unarchive") : t("coffees.archive")}</button>
        <a class="btn sm ghost" href="#/coffees">← ${t("coffees.title")}</a>
      </div>
    </div>
    <section class="card">
      <form class="row" id="grind-form" style="align-items:flex-end;gap:12px;flex-wrap:wrap">
        <div class="field" style="margin:0"><label>${t("now.grind")}</label><input name="grind" value="${esc(c.last_grind ?? "")}" placeholder="–" style="width:7em" inputmode="decimal" autocomplete="off"></div>
        <button class="btn primary" type="submit">${c.in_use ? t("coffees.save_grind") : t("coffees.use")}</button>
        <span class="faint small" style="flex:1;min-width:14em">${c.in_use ? t("coffees.grind_hint_in_use") : t("coffees.grind_hint")}</span>
      </form>
    </section>
    <div class="grid cols-3" style="margin-bottom:14px">
      <div class="card stat"><span class="v num">${c.shots}</span><span class="l">${t("coffees.shots")}</span></div>
      <div class="card stat"><span class="v num">${c.avg_seconds ?? "–"} s</span><span class="l">${t("shot.time")}</span></div>
      <div class="card stat"><span class="v num">${fmt.ratio(c.avg_ratio)}</span><span class="l">${t("shot.ratio")}</span></div>
      <div class="card stat"><span class="v num">${c.avg_rating ?? "–"}</span><span class="l">${t("coffees.rating")}</span></div>
      <div class="card stat"><span class="v num">${c.bags}</span><span class="l">${t("coffees.bags")}</span></div>
      <div class="card stat"><span class="v num" style="font-size:1rem">${targets}</span><span class="l">${t("coffees.targets")}</span></div>
    </div>
    ${suggestionLine}
    <section class="card">
      <div class="card-head"><h2>${t("coffees.aging")}</h2><span class="faint small">${t("coffees.aging_hint")}</span></div>
      ${aging.length >= 3 ? `<div class="grid cols-2"><div class="chart chart-stat" id="age-time"></div><div class="chart chart-stat" id="age-ratio"></div></div>` : `<p class="empty">${t("coffees.aging_empty")}</p>`}
    </section>
    <section class="card">
      <div class="card-head"><h2>${t("coffees.bags")}</h2>${c.bag_g ? "" : `<span class="faint small">${t("coffees.bags_hint")}</span>`}</div>
      ${bags.length ? `<table><thead><tr><th>${t("setup.roast_date")}</th><th class="r">${t("coffees.opened")}</th><th class="r">${t("coffees.shots")}</th><th class="r">${t("coffees.used")}</th><th class="r">${t("coffees.remaining")}</th><th class="r">${t("coffees.per_day")}</th><th class="r">${t("coffees.days_left")}</th></tr></thead><tbody>${bags.map(bagRow).join("")}</tbody></table>` : `<p class="empty">${t("coffees.no_periods")}</p>`}
    </section>
    <div class="cols">
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${t("coffees.details")}</h2></div>
          ${form(c, t("coffees.save"))}
        </section>
        <section class="card">
          <div class="card-head"><h2>${t("coffees.periods")}</h2></div>
          ${setups.length ? `<div class="timeline">${setups.map((s) => `
            <div class="tl-item">
              <div class="when">${t("setup.since")} ${fmt.dateTime(s.valid_from)}</div>
              <div class="row"><span class="pill num">${t("now.grind")} ${s.grind_setting ?? "–"}</span><span class="pill num">${s.dose_g ?? "–"} g</span>${s.roast_date ? `<span class="faint small">${t("setup.roast_date").toLowerCase()} ${s.roast_date}</span>` : ""}${s.note ? `<span class="faint small">${s.note}</span>` : ""}</div>
            </div>`).join("")}</div>` : `<p class="empty">${t("coffees.no_periods")}</p>`}
        </section>
      </div>
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${t("coffees.recent")}</h2></div>
          <div class="list">${shots.length ? shots.slice(0, 30).map(shotRow).join("") : `<p class="empty">${t("history.empty")}</p>`}</div>
        </section>
      </div>
    </div>`;
  const cleanups = [];
  if (aging.length >= 3) {
    // Colour by grind, so a grind change does not read as the coffee aging.
    const grinds = [...new Set(aging.map((p) => p.grind_setting ?? "?"))];
    const groups = aging.map((p) => grinds.indexOf(p.grind_setting ?? "?"));
    const labels = Object.fromEntries(grinds.map((g, i) => [i, `${t("now.grind")} ${g}`]));
    const days = aging.map((p) => Math.round(p.days * 10) / 10);
    cleanups.push(scatterChart(view.querySelector("#age-time"), days, aging.map((p) => p.seconds), groups, labels, { xLabel: t("coffees.days_since_roast"), yLabel: "s" }));
    const withRatio = aging.filter((p) => p.ratio != null);
    cleanups.push(scatterChart(view.querySelector("#age-ratio"), withRatio.map((p) => Math.round(p.days * 10) / 10), withRatio.map((p) => p.ratio), withRatio.map((p) => grinds.indexOf(p.grind_setting ?? "?")), labels, { xLabel: t("coffees.days_since_roast"), yLabel: "1:x" }));
  }
  const f = view.querySelector("#cf");
  suggestRoasters(f.roaster, roasters);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (await submitCoffee(f, (input) => api.updateCoffee(c.id, input))) renderDetail(view, id);
  };
  view.querySelector("#archive").onclick = async () => {
    await api.updateCoffee(c.id, { archived: !c.archived });
    renderDetail(view, id);
  };
  // One field for both cases: on the coffee in use it adjusts the grind; on
  // any other it switches to the coffee, at the grind typed or, left as shown,
  // at the one it was last used with. A grind is a period's, so a coffee not
  // in use cannot be given one without being put to use.
  const gf = view.querySelector("#grind-form");
  gf.onsubmit = async (e) => {
    e.preventDefault();
    const grind = gf.grind.value.trim();
    const change = c.in_use ? {} : { coffee_id: c.id };
    if (grind && grind !== (c.last_grind ?? "")) change.grind_setting = grind;
    if (c.in_use && !("grind_setting" in change)) return;
    let setup;
    try { ({ setup } = await api.recordSetup(change)); } catch (err) { toast(err.message, "bad"); return; }
    toast(c.in_use
      ? t("coffees.grind_saved", { grind: setup.grind_setting ?? "–" })
      : setup?.grind_setting
        ? t("coffees.now_in_use_grind", { name: c.name, grind: setup.grind_setting })
        : t("coffees.now_in_use", { name: c.name }));
    renderDetail(view, id);
  };

  return () => cleanups.forEach((fn) => fn && fn());
}

export async function renderCoffees(view, [id]) {
  if (id) return renderDetail(view, Number(id));
  return renderList(view);
}
