// Sprinkle & Sprout front end. Everything is rendered with DOM nodes and text, never innerHTML.
const $ = (sel) => document.querySelector(sel);

const KIND = {
  water: { noun: "Watering", done: "Watered", verb: "Water" },
  fertilize: { noun: "Fertilizing", done: "Fertilized", verb: "Fertilize" },
};
const KINDS = Object.keys(KIND);
const STATUS_LABEL = { overdue: "Overdue", soon: "Due soon", ok: "OK", paused: "Paused", none: "No schedule" };

// ---------- Helpers ----------

// h("div", { class: "x", onclick: fn }, child, "text", ...) builds an element. Strings become text nodes.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [key, val] of Object.entries(props)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "class") el.className = val;
    else if (key === "value") value = val; // set after children, so <select> options exist
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), val);
    else if (key === "checked" || key === "disabled" || key === "hidden") el[key] = val;
    else el.setAttribute(key, val === true ? "" : val);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (value !== undefined) el.value = value;
  return el;
}

// Replaces an element's children. Arrays are flattened and null/false entries skipped, as in h().
function setChildren(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json" } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "request failed"), { status: res.status });
  return data;
}

function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayDiff(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function fmtDate(iso) {
  if (!iso) return "";
  const sameYear = iso.slice(0, 4) === todayIso().slice(0, 4);
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    timeZone: "UTC",
  });
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function toast(message) {
  const t = h("div", { class: "toast", role: "status" }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), 2400);
}

function dueText(c) {
  if (c.status === "none") return "No schedule set";
  if (c.status === "paused") return `Paused until ${fmtDate(c.paused_until)}${c.pause_reason ? ` (${c.pause_reason})` : ""}`;
  if (c.days_until < 0) return `Overdue by ${plural(-c.days_until, "day")}`;
  if (c.days_until === 0) return "Due today";
  if (c.days_until === 1) return "Due tomorrow";
  return `Due in ${c.days_until} days · ${fmtDate(c.next_due)}`;
}

function lastText(c) {
  if (!c.last_on) return "Never logged";
  const ago = dayDiff(c.last_on, todayIso());
  return `Last ${fmtDate(c.last_on)}${ago > 0 ? ` (${plural(ago, "day")} ago)` : ago === 0 ? " (today)" : ""}`;
}

function chip(status, label) {
  return h("span", { class: `chip chip-${status}` }, label ?? STATUS_LABEL[status]);
}

function kindChip(kind) {
  return h("span", { class: `chip chip-kind-${kind}` }, `${KIND[kind].done}`);
}

function field(label, control) {
  return h("label", {}, label, control);
}

function datalist(id, options) {
  return h("datalist", { id }, options.map((o) => h("option", { value: o })));
}

// Disables a button while an async action runs, and shows errors as a toast.
function guarded(fn) {
  return async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await fn();
    } catch (err) {
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  };
}

async function logCare(plantIds, kind, doneOn, notes = "") {
  await api("/api/events", { method: "POST", body: { plant_ids: plantIds, kind, done_on: doneOn, notes } });
}

// ---------- Overview (spreadsheet) ----------

// Overview is a grid: one row per plant, one column per kind of care. Tick what you did, pick a date, save.
const overviewState = { location: "", attentionOnly: true, date: "", picked: { water: new Set(), fertilize: new Set() } };

function urgency(p) {
  const days = KINDS.filter((k) => p[k].status !== "paused" && p[k].status !== "none").map((k) => p[k].days_until);
  return days.length > 0 ? Math.min(...days) : Infinity;
}

const needsCare = (c) => c.status === "overdue" || c.status === "soon";

// Short status for the grid and plant tiles: the full due date lives on the plant page.
function shortDue(c) {
  if (c.status === "none") return "No schedule";
  if (c.status === "paused") return `Paused until ${fmtDate(c.paused_until)}`;
  if (c.days_until < 0) return `Overdue by ${plural(-c.days_until, "day")}`;
  if (c.days_until === 0) return "Due today";
  if (c.days_until === 1) return "Due tomorrow";
  return `Due in ${c.days_until} days`;
}

// Compact wording for the Overview grid, where cells are narrow.
const shortDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function cellDue(c) {
  if (c.status === "none") return "None set";
  if (c.status === "paused") return "Paused";
  if (c.days_until < 0) return `${-c.days_until}d late`;
  if (c.days_until === 0) return "Today";
  if (c.days_until === 1) return "Tomorrow";
  return `In ${c.days_until}d`;
}

function cellSub(c) {
  if (c.status === "paused") return `Until ${shortDate(c.paused_until)}`;
  return c.last_on ? `Last ${shortDate(c.last_on)}` : "Never done";
}

function countsText(kind, plants) {
  const n = (s) => plants.filter((p) => p[kind].status === s).length;
  const parts = [n("overdue") ? `${n("overdue")} overdue` : null, n("soon") ? `${n("soon")} soon` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "On track";
}

async function viewOverview() {
  const root = h("div");
  const st = overviewState;
  st.date = "";
  let plants = [];

  function render() {
    for (const k of KINDS) st.picked[k] = new Set([...st.picked[k]].filter((id) => plants.some((p) => p.id === id)));
    const locations = [...new Set(plants.map((p) => p.location).filter(Boolean))].sort();
    if (!locations.includes(st.location)) st.location = "";

    const shown = plants
      .filter((p) => !st.location || p.location === st.location)
      .filter((p) => !st.attentionOnly || KINDS.some((k) => needsCare(p[k])))
      .sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name));

    // Save bar: appears once anything is ticked.
    const summary = h("strong", { role: "status" });
    const dateInput = h("input", { type: "date", value: st.date || todayIso(), max: todayIso(), "aria-label": "Date done", onchange: (e) => (st.date = e.target.value) });
    const save = h(
      "button",
      {
        type: "button",
        onclick: guarded(async () => {
          const date = dateInput.value || todayIso();
          const done = [];
          try {
            for (const k of KINDS) {
              const ids = [...st.picked[k]];
              if (ids.length === 0) continue;
              await logCare(ids, k, date);
              st.picked[k].clear();
              done.push(`${KIND[k].done.toLowerCase()} ${plural(ids.length, "plant")}`);
            }
            toast(done.length ? `Saved: ${done.join(", ")}` : "Nothing to save");
          } finally {
            await draw();
          }
        }),
      },
      "Save",
    );
    const bar = h(
      "div",
      { class: "action-bar" },
      summary,
      dateInput,
      save,
      h(
        "button",
        {
          type: "button",
          class: "secondary",
          onclick: () => {
            for (const k of KINDS) st.picked[k].clear();
            render();
          },
        },
        "Clear",
      ),
    );
    function refreshBar() {
      const w = st.picked.water.size;
      const f = st.picked.fertilize.size;
      bar.hidden = w + f === 0;
      summary.textContent = [w ? `${w} watered` : null, f ? `${f} fertilized` : null].filter(Boolean).join(" · ");
    }

    const cell = (p, k) => {
      const c = p[k];
      const box = h("input", {
        type: "checkbox",
        checked: st.picked[k].has(p.id),
        "aria-label": `${p.name}: ${KIND[k].done.toLowerCase()}`,
        onchange: (e) => {
          if (e.target.checked) st.picked[k].add(p.id);
          else st.picked[k].delete(p.id);
          td.classList.toggle("picked", e.target.checked);
          refreshBar();
        },
      });
      const td = h(
        "td",
        { class: `s-${c.status}${st.picked[k].has(p.id) ? " picked" : ""}` },
        h("label", { class: "cell-care" }, box, h("span", { class: "cell-text" }, h("span", { class: "cell-due" }, cellDue(c)), h("span", { class: "cell-last" }, cellSub(c)))),
      );
      return td;
    };

    const table = h(
      "table",
      { class: "sheet" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, h("span", { class: "th-title" }, "Plant")),
          KINDS.map((k) =>
            h(
              "th",
              { scope: "col" },
              h("span", { class: "th-title" }, KIND[k].noun),
              h("span", { class: "th-sub" }, countsText(k, plants)),
            ),
          ),
        ),
      ),
      h(
        "tbody",
        {},
        shown.map((p) =>
          h(
            "tr",
            {},
            h("th", { scope: "row", class: "name" }, h("a", { href: `#/plant/${p.id}` }, p.name), p.location ? h("small", {}, p.location) : null),
            KINDS.map((k) => cell(p, k)),
          ),
        ),
      ),
    );

    // Filter row, in thirds: place, needs-attention, select all.
    const placeFilter =
      locations.length > 1
        ? field(
            "Place",
            h(
              "select",
              {
                value: st.location,
                onchange: (e) => {
                  st.location = e.target.value;
                  render();
                },
              },
              h("option", { value: "" }, "All"),
              locations.map((l) => h("option", { value: l }, l)),
            ),
          )
        : h("span");
    const attentionBox = h(
      "label",
      { class: "inline box" },
      h("input", {
        type: "checkbox",
        checked: st.attentionOnly,
        onchange: (e) => {
          st.attentionOnly = e.target.checked;
          render();
        },
      }),
      "Needs attention",
    );
    // Select all ticks the watering cell of every plant currently shown (the filters apply). Fertilizing is ticked by hand.
    const totalCells = shown.length;
    const pickedCells = shown.filter((p) => st.picked.water.has(p.id)).length;
    const selectAllInput = h("input", {
      type: "checkbox",
      checked: totalCells > 0 && pickedCells === totalCells,
      disabled: totalCells === 0,
      onchange: (e) => {
        for (const p of shown) (e.target.checked ? st.picked.water.add(p.id) : st.picked.water.delete(p.id));
        render();
      },
    });
    selectAllInput.indeterminate = pickedCells > 0 && pickedCells < totalCells;
    const selectAllBox = h("label", { class: "inline box" }, selectAllInput, "Select all");

    setChildren(
      root,
      h("div", { class: "page-head" }, h("h2", { class: "title-sm" }, "Overview"), h("span", { class: "hint" }, `${shown.length} of ${plural(plants.length, "plant")}`)),
      h("p", { class: "hint" }, "Tick what you did, choose the date, then save. Works for any number of plants."),
      h("div", { class: "toolbar toolbar-3" }, placeFilter, attentionBox, selectAllBox),
      plants.length === 0
        ? h("p", { class: "hint" }, "No plants yet. ", h("a", { href: "#/plant/new" }, "Add your first plant"), ".")
        : shown.length === 0
          ? h("p", { class: "hint" }, "Nothing needs attention right now.")
          : table,
      bar,
    );
    refreshBar();
  }

  async function draw() {
    plants = (await api(`/api/plants?today=${todayIso()}`)).plants;
    render();
  }
  await draw();
  return root;
}

// ---------- Plants ----------

const plantsFilter = { location: "", attentionOnly: false };

function summaryCard(kind, plants) {
  const counts = { overdue: 0, soon: 0, ok: 0, paused: 0 };
  for (const p of plants) if (p[kind].status in counts) counts[p[kind].status]++;
  const chips = Object.keys(counts)
    .filter((s) => counts[s] > 0)
    .map((s) => chip(s, `${counts[s]} ${STATUS_LABEL[s].toLowerCase()}`));
  return h("div", { class: "card summary" }, h("h3", {}, KIND[kind].noun), h("div", { class: "chips" }, chips.length ? chips : h("span", { class: "hint" }, "Nothing scheduled")));
}

// One line per kind: status text on the left, the action button on the right.
function careRow(p, kind, refresh) {
  const c = p[kind];
  return h(
    "div",
    { class: "care-row" },
    h("div", { class: `care-status status-${c.status}` }, h("span", { class: "care-kind" }, KIND[kind].verb), h("span", { class: "care-due" }, shortDue(c))),
    h(
      "button",
      {
        type: "button",
        class: `small care-button kind-${kind}`,
        onclick: guarded(async () => {
          await logCare([p.id], kind, todayIso());
          toast(`${KIND[kind].done} ${p.name}`);
          await refresh();
        }),
      },
      KIND[kind].done,
    ),
  );
}

async function viewPlants() {
  const root = h("div");
  async function draw() {
    const { plants } = await api(`/api/plants?today=${todayIso()}`);
    const locations = [...new Set(plants.map((p) => p.location).filter(Boolean))].sort();
    if (!locations.includes(plantsFilter.location)) plantsFilter.location = "";

    const shown = plants
      .filter((p) => !plantsFilter.location || p.location === plantsFilter.location)
      .filter((p) => !plantsFilter.attentionOnly || KINDS.some((k) => needsCare(p[k])))
      .sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name));

    setChildren(
      root,
      h("div", { class: "summary-grid" }, KINDS.map((k) => summaryCard(k, plants))),
      h(
        "div",
        { class: "page-head" },
        h("h2", {}, `Plants (${plants.length})`),
        h("a", { href: "#/plant/new" }, h("button", { type: "button", class: "small" }, "+ Add plant")),
      ),
      h(
        "div",
        { class: "toolbar" },
        locations.length > 1
          ? field(
              "Place",
              h(
                "select",
                {
                  value: plantsFilter.location,
                  onchange: (e) => {
                    plantsFilter.location = e.target.value;
                    draw();
                  },
                },
                h("option", { value: "" }, "Everywhere"),
                locations.map((l) => h("option", { value: l }, l)),
              ),
            )
          : null,
        h(
          "label",
          { class: "inline" },
          h("input", {
            type: "checkbox",
            checked: plantsFilter.attentionOnly,
            onchange: (e) => {
              plantsFilter.attentionOnly = e.target.checked;
              draw();
            },
          }),
          "Needs attention only",
        ),
      ),
      plants.length === 0 ? h("p", { class: "hint" }, "No plants yet. Add your first one.") : null,
      shown.length === 0 && plants.length > 0 ? h("p", { class: "hint" }, "Nothing needs attention right now.") : null,
      shown.map((p) =>
        h(
          "div",
          { class: "card plant-card" },
          h(
            "div",
            { class: "plant-head" },
            h("div", {}, h("h3", {}, h("a", { href: `#/plant/${p.id}` }, p.name)), p.location ? h("p", { class: "plant-place" }, p.location) : null),
            h(
              "div",
              { class: "plant-head-side" },
              // Newest photo, only when the plant has one.
              p.latest_photo_id ? h("img", { class: "plant-thumb", src: `/api/photos/${p.latest_photo_id}?size=thumb`, alt: "", loading: "lazy" }) : null,
              h("span", { class: "plant-go", "aria-hidden": "true" }, "›"),
            ),
          ),
          KINDS.map((k) => careRow(p, k, draw)),
        ),
      ),
    );
  }
  await draw();
  return root;
}

// ---------- Fertilizer batches ----------

// Plants with the same ratio, form and strength can be fed from one mix.
async function viewBatches() {
  const root = h("div");
  async function draw() {
    const { plants } = await api(`/api/plants?today=${todayIso()}`);
    const groups = new Map();
    for (const p of plants) {
      if (!p.fert_ratio && !p.fert_form && !p.fert_strength) continue;
      const key = [p.fert_ratio, p.fert_form, p.fert_strength].join("|");
      if (!groups.has(key)) groups.set(key, { recipe: [p.fert_ratio, p.fert_form, p.fert_strength].filter(Boolean).join(" · "), plants: [] });
      groups.get(key).plants.push(p);
    }
    const isDue = (p) => p.fertilize.status === "overdue" || p.fertilize.status === "soon";
    const list = [...groups.values()]
      .map((g) => ({ ...g, due: g.plants.filter(isDue), plants: [...g.plants].sort((a, b) => Number(isDue(b)) - Number(isDue(a)) || a.name.localeCompare(b.name)) }))
      .sort((a, b) => b.due.length - a.due.length || a.recipe.localeCompare(b.recipe));

    setChildren(
      root,
      h("h2", {}, "Fertilizer Batches"),
      h("p", { class: "hint" }, "Plants that share a recipe can be fed from one mix. Plants due or due soon are listed first."),
      list.length === 0 ? h("p", { class: "hint" }, "No plants have a fertilizer recipe yet. Add one on a plant's Edit page.") : null,
      list.map((g) =>
        h(
          "div",
          { class: `card batch${g.due.length > 0 ? " batch-due" : ""}` },
          h("div", { class: "batch-head" }, h("h3", {}, g.recipe), g.due.length > 0 ? chip("soon", `${g.due.length} due`) : chip("ok", "None due")),
          h(
            "div",
            { class: "batch-plants" },
            g.plants.map((p) =>
              h(
                "div",
                { class: `batch-plant status-${p.fertilize.status}` },
                h("a", { class: "plant-link", href: `#/plant/${p.id}` }, p.name),
                h("span", { class: "care-due" }, shortDue(p.fertilize)),
              ),
            ),
          ),
          h(
            "div",
            { class: "actions" },
            h(
              "button",
              {
                type: "button",
                class: "small kind-fertilize",
                disabled: g.due.length === 0,
                onclick: guarded(async () => {
                  await logCare(g.due.map((p) => p.id), "fertilize", todayIso());
                  toast(`Fertilized ${plural(g.due.length, "plant")}`);
                  await draw();
                }),
              },
              g.due.length === 0 ? "Nothing due" : `Fertilized ${plural(g.due.length, "due plant")} today`,
            ),
          ),
        ),
      ),
    );
  }
  await draw();
  return root;
}

// ---------- Plant page ----------

function eventRow(ev, { showPlant, refresh }) {
  const date = h("input", { type: "date", value: ev.done_on, required: true });
  const kind = h("select", { value: ev.kind }, KINDS.map((k) => h("option", { value: k }, KIND[k].done)));
  const notes = h("input", { value: ev.notes, maxlength: "200", placeholder: "Optional note" });
  const editor = h(
    "div",
    { hidden: true },
    h("div", { class: "editor" }, field("Date", date), field("Type", kind), field("Note", notes)),
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        {
          type: "button",
          class: "small",
          onclick: guarded(async () => {
            await api(`/api/events/${ev.id}`, { method: "PUT", body: { done_on: date.value, kind: kind.value, notes: notes.value } });
            toast("Updated");
            await refresh();
          }),
        },
        "Save",
      ),
      h("button", { type: "button", class: "small secondary", onclick: () => (editor.hidden = true) }, "Cancel"),
    ),
  );
  const eventLine = h("div", { class: "event-line" }, kindChip(ev.kind), h("strong", {}, fmtDate(ev.done_on)));
  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "event-main" },
      // Line 1: the plant (or the date, on a plant's own page) with Edit and Delete on the right.
      h(
        "div",
        { class: "event-top" },
        showPlant ? h("a", { class: "plant-link", href: `#/plant/${ev.plant_id}` }, ev.plant_name) : eventLine,
        h(
          "div",
          { class: "row-actions" },
          h("button", { type: "button", class: "small secondary", onclick: () => (editor.hidden = !editor.hidden) }, "Edit"),
          h(
            "button",
            {
              type: "button",
              class: "small danger",
              onclick: guarded(async () => {
                if (!confirm("Delete this entry?")) return;
                await api(`/api/events/${ev.id}`, { method: "DELETE" });
                await refresh();
              }),
            },
            "Delete",
          ),
        ),
      ),
      // Line 2: what was done and when.
      showPlant ? eventLine : null,
      ev.notes ? h("span", { class: "hint event-note" }, ev.notes) : null,
    ),
    editor,
  );
}

function pauseSummary(p) {
  const dates = `${fmtDate(p.current_start)} – ${fmtDate(p.current_end)}`;
  return [dates, p.yearly ? "repeats yearly" : null].filter(Boolean).join("  ");
}

function statusCard(plant, kind, refresh) {
  const c = plant[kind];
  const otherDate = h("input", { type: "date", value: todayIso(), max: todayIso() });
  const note = h("input", { maxlength: "200", placeholder: "e.g. extra water, new pot" });
  return h(
    "div",
    { class: "card" },
    h("h3", {}, `${KIND[kind].noun}`),
    h("p", { class: "big-status" }, chip(c.status), " ", dueText(c)),
    h("p", { class: "hint" }, `${lastText(c)}${c.every_days ? ` · every ${plural(c.every_days, "day")}` : ""}`),
    field("Note (optional)", note),
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        {
          type: "button",
          class: `small kind-${kind}`,
          onclick: guarded(async () => {
            await logCare([plant.id], kind, todayIso(), note.value.trim());
            toast(`${KIND[kind].done} ${plant.name}`);
            await refresh();
          }),
        },
        `${KIND[kind].done} today`,
      ),
    ),
    h(
      "div",
      { class: "actions" },
      otherDate,
      h(
        "button",
        {
          type: "button",
          class: "small secondary",
          onclick: guarded(async () => {
            await logCare([plant.id], kind, otherDate.value, note.value.trim());
            toast(`Logged ${KIND[kind].done.toLowerCase()} on ${fmtDate(otherDate.value)}`);
            await refresh();
          }),
        },
        "Log on this date",
      ),
    ),
  );
}

// ---------- Photos ----------

// Photos are for quick reference, so they are shrunk in the browser before upload (the originals stay on your phone).
const PHOTO_EDGE = 1200;
const PHOTO_QUALITY = 0.75;
const THUMB_EDGE = 300;
const THUMB_QUALITY = 0.7;
const PHOTO_MAX_BYTES = 900_000; // the server refuses anything over 1,000,000

function fmtBytes(n) {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${(n / 1_000_000_000).toFixed(2)} GB`;
}

function fmtStamp(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function jpegBlob(canvas, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't prepare that photo"))), "image/jpeg", quality),
  );
}

async function decodeImage(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" }); // respects the phone's rotation
  } catch {
    try {
      return await createImageBitmap(file);
    } catch {
      throw new Error("Couldn't read that image");
    }
  }
}

// Returns the full-size JPEG and the thumbnail JPEG for a picked image file.
async function prepareJpegs(file) {
  const bitmap = await decodeImage(file);
  try {
    const scaled = (edge) => {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // transparent PNGs would turn black as JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas;
    };
    let photo = await jpegBlob(scaled(PHOTO_EDGE), PHOTO_QUALITY);
    if (photo.size > PHOTO_MAX_BYTES) photo = await jpegBlob(scaled(900), 0.6);
    const thumb = await jpegBlob(scaled(THUMB_EDGE), THUMB_QUALITY);
    return { photo, thumb };
  } finally {
    bitmap.close();
  }
}

async function uploadPhoto(plantId, file) {
  const { photo, thumb } = await prepareJpegs(file);
  const form = new FormData();
  form.append("photo", photo, "photo.jpg");
  form.append("thumb", thumb, "thumb.jpg");
  const res = await fetch(`/api/plants/${encodeURIComponent(plantId)}/photos`, { method: "POST", body: form, credentials: "same-origin" });
  if (res.status === 401) return location.reload();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Upload failed");
}

function saveFile(url) {
  const a = h("a", { href: url, download: "" });
  document.body.append(a);
  a.click();
  a.remove();
}

// The photos card on a plant page: thumbnail grid, add button, and a viewer with Download and Delete.
function photosCard(plantId) {
  let photos = [];
  let index = 0;
  const status = h("p", { class: "hint", role: "status" });
  const grid = h("div", { class: "photo-grid" });
  const empty = h("p", { class: "hint" }, "No photos yet.");
  const picker = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: () => addFiles() });
  const addButton = h("button", { type: "button", class: "small", onclick: () => picker.click() }, "+ Add photos");

  // Viewer
  const viewImg = h("img", { class: "viewer-img", alt: "Plant photo" });
  const viewTitle = h("strong", {});
  const prev = h("button", { type: "button", class: "small secondary", onclick: () => step(-1) }, "‹ Prev");
  const next = h("button", { type: "button", class: "small secondary", onclick: () => step(1) }, "Next ›");
  const download = h("button", { type: "button", class: "small secondary", onclick: () => saveFile(`/api/photos/${photos[index].id}?download=1`) }, "Download");
  const remove = h(
    "button",
    {
      type: "button",
      class: "small danger",
      onclick: guarded(async () => {
        if (!confirm("Delete this photo?")) return;
        await api(`/api/photos/${photos[index].id}`, { method: "DELETE" });
        toast("Photo deleted");
        await load();
        if (photos.length === 0) viewer.close();
        else showPhoto(Math.min(index, photos.length - 1));
      }),
    },
    "Delete",
  );
  const viewer = h(
    "dialog",
    { class: "photo-viewer", "aria-label": "Photo" },
    h(
      "div",
      { class: "viewer-body" },
      h("div", { class: "viewer-top" }, viewTitle, h("button", { type: "button", class: "small secondary", onclick: () => viewer.close() }, "Close")),
      viewImg,
      h("p", { class: "hint viewer-tip" }, "On iPhone: touch and hold the photo to save it to Photos."),
      h("div", { class: "viewer-actions" }, h("div", { class: "row-actions" }, prev, next), h("div", { class: "row-actions" }, download, remove)),
    ),
  );
  // Tapping the dark area outside the photo closes it; arrow keys move between photos.
  viewer.addEventListener("click", (e) => {
    if (e.target === viewer) viewer.close();
  });
  viewer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  });

  function showPhoto(i) {
    index = i;
    const p = photos[i];
    viewImg.src = `/api/photos/${p.id}`;
    viewTitle.textContent = `${fmtStamp(p.created_at)} · ${i + 1} of ${photos.length}`;
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
  }
  function step(d) {
    const i = index + d;
    if (i >= 0 && i < photos.length) showPhoto(i);
  }
  function open(i) {
    showPhoto(i);
    viewer.showModal();
  }

  function draw() {
    empty.hidden = photos.length > 0;
    setChildren(
      grid,
      photos.map((p, i) =>
        h(
          "button",
          { type: "button", class: "photo-tile", "aria-label": `Open photo from ${fmtStamp(p.created_at)}`, onclick: () => open(i) },
          h("img", { src: `/api/photos/${p.id}?size=thumb`, alt: "", loading: "lazy" }),
        ),
      ),
    );
  }

  async function load() {
    photos = (await api(`/api/plants/${encodeURIComponent(plantId)}/photos`)).photos;
    draw();
  }

  async function addFiles() {
    const files = [...picker.files];
    picker.value = "";
    if (files.length === 0) return;
    addButton.disabled = true;
    let added = 0;
    let lastError = "";
    for (const [i, file] of files.entries()) {
      status.textContent = files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : "Uploading…";
      try {
        await uploadPhoto(plantId, file);
        added++;
      } catch (err) {
        lastError = err.message;
      }
    }
    status.textContent = "";
    addButton.disabled = false;
    if (added > 0) toast(`Added ${plural(added, "photo")}`);
    if (lastError) toast(added < files.length ? `${plural(files.length - added, "photo")} not added: ${lastError}` : lastError);
    await load().catch((err) => toast(err.message));
  }

  const card = h(
    "div",
    { class: "card" },
    h("div", { class: "photos-head" }, h("h3", {}, "Photos"), addButton, picker),
    status,
    empty,
    grid,
    viewer,
  );
  load().catch((err) => setChildren(empty, err.message));
  return card;
}

async function viewPlant(id, sub) {
  if (id === "new") return plantForm(null);
  const root = h("div");
  async function draw() {
    const data = await api(`/api/plants/${id}?today=${todayIso()}`);
    const { plant, events, pauses } = data;
    if (sub === "edit") {
      setChildren(root, plantForm(plant));
      return;
    }
    let eventFilter = "";
    const history = h("div");
    const drawHistory = () => {
      const list = events.filter((e) => !eventFilter || e.kind === eventFilter);
      setChildren(history, 
        list.length === 0 ? h("p", { class: "hint" }, "Nothing logged yet.") : list.map((e) => eventRow(e, { showPlant: false, refresh: draw })),
      );
    };
    drawHistory();

    const recipe = [plant.fert_ratio, plant.fert_form, plant.fert_strength].filter(Boolean).join(" · ");
    const facts = [
      ["Place", plant.location],
      ["Light", plant.light],
      ["Soil", plant.soil],
      ["Fertilizer", recipe],
      ["Pruning", plant.pruning],
      ["Notes", plant.notes],
    ].filter(([, v]) => v);

    setChildren(root, 
      h("a", { class: "back-link", href: "#/plants" }, h("span", { class: "back-arrow", "aria-hidden": "true" }, "‹"), "All plants"),
      h(
        "div",
        { class: "page-head" },
        h("h2", {}, plant.name),
        h("a", { href: `#/plant/${plant.id}/edit` }, h("button", { type: "button", class: "small secondary" }, "Edit plant")),
      ),
      h("div", { class: "grid-2" }, KINDS.map((k) => statusCard(plant, k, draw))),
      photosCard(plant.id),
      facts.length > 0
        ? h("div", { class: "card" }, h("h3", {}, "Care notes"), h("dl", { class: "facts" }, facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])))
        : null,
      pauses.length > 0
        ? h(
            "div",
            { class: "card" },
            h("h3", {}, "Pauses that apply"),
            pauses.map((p) =>
              h(
                "p",
                {},
                h("span", { class: `chip chip-kind-${p.kind}` }, `${KIND[p.kind].noun}`),
                ` ${pauseSummary(p)} · ${p.plant_id ? "this plant" : "all plants"}${p.reason ? ` · ${p.reason}` : ""}`,
              ),
            ),
            h("p", { class: "hint" }, h("a", { href: "#/pauses" }, "Manage pauses")),
          )
        : null,
      h(
        "div",
        { class: "page-head" },
        h("h2", {}, "History"),
        h(
          "select",
          {
            "aria-label": "Show",
            value: eventFilter,
            onchange: (e) => {
              eventFilter = e.target.value;
              drawHistory();
            },
          },
          h("option", { value: "" }, "All care"),
          KINDS.map((k) => h("option", { value: k }, KIND[k].noun)),
        ),
      ),
      history,
    );
  }
  await draw();
  return root;
}

function plantForm(plant) {
  const v = (key) => (plant ? (plant[key] ?? "") : "");
  const num = (key) => (plant && plant[key] !== null ? String(plant[key]) : "");
  const f = {
    name: h("input", { value: v("name"), maxlength: "60", required: true }),
    location: h("input", { value: v("location"), maxlength: "40", list: "location-options", placeholder: "Indoor, Outdoor, Kitchen…" }),
    water: h("input", { type: "number", min: "1", max: "3650", inputmode: "numeric", value: num("water_every_days"), placeholder: "e.g. 10" }),
    fert: h("input", { type: "number", min: "1", max: "3650", inputmode: "numeric", value: num("fert_every_days"), placeholder: "e.g. 30" }),
    ratio: h("input", { value: v("fert_ratio"), maxlength: "30", placeholder: "e.g. 3-1-2" }),
    form: h("input", { value: v("fert_form"), maxlength: "30", list: "form-options", placeholder: "Liquid" }),
    strength: h("input", { value: v("fert_strength"), maxlength: "30", list: "strength-options", placeholder: "Half" }),
    light: h("input", { value: v("light"), maxlength: "300" }),
    soil: h("input", { value: v("soil"), maxlength: "300" }),
    pruning: h("textarea", { maxlength: "1000", value: v("pruning") }),
    notes: h("textarea", { maxlength: "2000", value: v("notes") }),
  };
  const body = () => ({
    name: f.name.value,
    location: f.location.value,
    water_every_days: f.water.value,
    fert_every_days: f.fert.value,
    fert_ratio: f.ratio.value,
    fert_form: f.form.value,
    fert_strength: f.strength.value,
    light: f.light.value,
    soil: f.soil.value,
    pruning: f.pruning.value,
    notes: f.notes.value,
  });
  const error = h("p", { class: "error", role: "alert" });
  const form = h(
    "form",
    {
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = "";
        try {
          if (plant) {
            await api(`/api/plants/${plant.id}`, { method: "PUT", body: body() });
            toast("Saved");
            location.hash = `#/plant/${plant.id}`;
          } else {
            const { id } = await api("/api/plants", { method: "POST", body: body() });
            toast("Plant added");
            location.hash = `#/plant/${id}`;
          }
        } catch (err) {
          error.textContent = err.message;
        }
      },
    },
    h("div", { class: "card" }, field("Name", f.name), field("Place", f.location)),
    h(
      "div",
      { class: "card" },
      h("h3", {}, "How often"),
      h("p", { class: "hint" }, "Leave a box empty if that care has no schedule."),
      h("div", { class: "grid-2" }, field("Water every (days)", f.water), field("Fertilize every (days)", f.fert)),
    ),
    h(
      "div",
      { class: "card" },
      h("h3", {}, "Fertilizer mix"),
      h("p", { class: "hint" }, "Plants with the same ratio, form, and strength can share one batch."),
      h("div", { class: "grid-2" }, field("Ratio", f.ratio), field("Form", f.form)),
      field("Strength", f.strength),
    ),
    h("div", { class: "card" }, h("h3", {}, "Care notes"), field("Light", f.light), field("Soil", f.soil), field("Pruning", f.pruning), field("Notes", f.notes)),
    datalist("location-options", ["Indoor", "Outdoor"]),
    datalist("form-options", ["Liquid", "Slow-release", "Granular"]),
    datalist("strength-options", ["Full", "Half", "Quarter", "N/A"]),
    error,
    h(
      "div",
      { class: "actions" },
      h("button", { type: "submit" }, plant ? "Save changes" : "Add plant"),
      h("a", { href: plant ? `#/plant/${plant.id}` : "#/plants" }, h("button", { type: "button", class: "secondary" }, "Cancel")),
      plant
        ? h(
            "button",
            {
              type: "button",
              class: "danger",
              onclick: guarded(async () => {
                if (!confirm(`Delete ${plant.name} and all of its history? This can't be undone.`)) return;
                await api(`/api/plants/${plant.id}`, { method: "DELETE" });
                toast("Plant deleted");
                location.hash = "#/plants";
              }),
            },
            "Delete plant",
          )
        : null,
    ),
  );
  return h("div", {}, h("h2", {}, plant ? `Edit ${plant.name}` : "Add a plant"), form);
}

// ---------- History ----------

const historyFilter = { plant: "", kind: "" };

async function viewHistory() {
  const [{ plants }, root] = [await api(`/api/plants?today=${todayIso()}`), h("div")];
  async function draw() {
    const params = new URLSearchParams();
    if (historyFilter.plant) params.set("plant", historyFilter.plant);
    if (historyFilter.kind) params.set("kind", historyFilter.kind);
    const { events } = await api(`/api/events?${params}`);
    setChildren(root, 
      h("h2", {}, "History"),
      h(
        "div",
        { class: "toolbar" },
        field(
          "Plant",
          h(
            "select",
            { value: historyFilter.plant, onchange: (e) => { historyFilter.plant = e.target.value; draw(); } },
            h("option", { value: "" }, "All plants"),
            plants.map((p) => h("option", { value: p.id }, p.name)),
          ),
        ),
        field(
          "Care",
          h(
            "select",
            { value: historyFilter.kind, onchange: (e) => { historyFilter.kind = e.target.value; draw(); } },
            h("option", { value: "" }, "Watering and fertilizing"),
            KINDS.map((k) => h("option", { value: k }, KIND[k].noun)),
          ),
        ),
      ),
      h("p", { class: "hint", role: "status" }, `${plural(events.length, "entry", "entries")}${events.length >= 500 ? " (showing the latest 500)" : ""}`),
      events.map((e) => eventRow(e, { showPlant: true, refresh: draw })),
    );
  }
  await draw();
  return root;
}

// ---------- Pauses ----------

function pauseRow(p, refresh) {
  const start = h("input", { type: "date", value: p.start_on, required: true });
  const end = h("input", { type: "date", value: p.end_on, required: true });
  const reason = h("input", { value: p.reason, maxlength: "100" });
  const yearly = h("input", { type: "checkbox", checked: p.yearly });
  const editor = h(
    "div",
    { hidden: true },
    h("div", { class: "editor" }, field("Starts", start), field("Ends", end), field("Reason", reason)),
    h("label", { class: "inline" }, yearly, "Repeat every year", p.yearly ? " (these dates repeat)" : ""),
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        {
          type: "button",
          class: "small",
          onclick: guarded(async () => {
            await api(`/api/pauses/${p.id}`, { method: "PUT", body: { start_on: start.value, end_on: end.value, yearly: yearly.checked, reason: reason.value } });
            toast("Updated");
            await refresh();
          }),
        },
        "Save",
      ),
      h("button", { type: "button", class: "small secondary", onclick: () => (editor.hidden = true) }, "Cancel"),
    ),
  );
  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "row-main" },
      h("span", { class: `chip chip-kind-${p.kind}` }, `${KIND[p.kind].noun}`),
      h("strong", {}, pauseSummary(p)),
      p.plant_id ? h("a", { class: "plant-link", href: `#/plant/${p.plant_id}` }, p.plant_name) : h("span", { class: "chip chip-tag" }, "All plants"),
      p.reason ? h("span", { class: "hint grow" }, p.reason) : h("span", { class: "grow" }),
      h("button", { type: "button", class: "linkish", onclick: () => (editor.hidden = !editor.hidden) }, "Edit"),
      h(
        "button",
        {
          type: "button",
          class: "danger",
          onclick: guarded(async () => {
            if (!confirm("Delete this pause?")) return;
            await api(`/api/pauses/${p.id}`, { method: "DELETE" });
            await refresh();
          }),
        },
        "Delete",
      ),
    ),
    editor,
  );
}

async function viewPauses() {
  const [{ plants }, root] = [await api(`/api/plants?today=${todayIso()}`), h("div")];
  const draft = { kinds: new Set(), scope: "all", plants: new Set(), start: todayIso(), end: todayIso(), yearly: false, reason: "" };

  async function draw() {
    const { pauses } = await api(`/api/pauses?today=${todayIso()}`);
    const section = (title, state) => {
      const list = pauses.filter((p) => p.state === state);
      return list.length ? [h("h2", {}, title), list.map((p) => pauseRow(p, draw))] : [];
    };

    const error = h("p", { class: "error", role: "alert" });
    const plantList = h(
      "div",
      { class: "checklist", hidden: draft.scope !== "some" },
      plants.map((p) =>
        h(
          "label",
          { class: "check" },
          h("input", { type: "checkbox", checked: draft.plants.has(p.id), onchange: (e) => (e.target.checked ? draft.plants.add(p.id) : draft.plants.delete(p.id)) }),
          h("span", { class: "name" }, p.name),
        ),
      ),
    );

    const form = h(
      "form",
      {
        class: "card",
        onsubmit: async (event) => {
          event.preventDefault();
          error.textContent = "";
          if (draft.scope === "some" && draft.plants.size === 0) {
            error.textContent = "Choose at least one plant, or switch to All plants.";
            return;
          }
          try {
            await api("/api/pauses", {
              method: "POST",
              body: {
                kinds: [...draft.kinds],
                plant_ids: draft.scope === "some" ? [...draft.plants] : [],
                start_on: draft.start,
                end_on: draft.end,
                yearly: draft.yearly,
                reason: draft.reason,
              },
            });
            toast("Pause added");
            draft.kinds.clear();
            draft.plants.clear();
            draft.reason = "";
            draft.yearly = false;
            await draw();
          } catch (err) {
            error.textContent = err.message;
          }
        },
      },
      h("h3", {}, "Add a pause"),
      h("p", { class: "hint" }, "Pause watering, fertilizing, or both. Anything that would come due during a pause moves to the day it ends."),
      h(
        "div",
        { class: "actions" },
        KINDS.map((k) =>
          h(
            "label",
            { class: "inline" },
            h("input", { type: "checkbox", checked: draft.kinds.has(k), onchange: (e) => (e.target.checked ? draft.kinds.add(k) : draft.kinds.delete(k)) }),
            `${KIND[k].noun}`,
          ),
        ),
      ),
      h(
        "div",
        { class: "actions" },
        h("label", { class: "inline" }, h("input", { type: "radio", name: "scope", checked: draft.scope === "all", onchange: () => { draft.scope = "all"; plantList.hidden = true; } }), "All plants"),
        h("label", { class: "inline" }, h("input", { type: "radio", name: "scope", checked: draft.scope === "some", onchange: () => { draft.scope = "some"; plantList.hidden = false; } }), "Choose plants"),
      ),
      plantList,
      h(
        "div",
        { class: "grid-2" },
        field("From", h("input", { type: "date", value: draft.start, required: true, onchange: (e) => (draft.start = e.target.value) })),
        field("Through", h("input", { type: "date", value: draft.end, required: true, onchange: (e) => (draft.end = e.target.value) })),
      ),
      field("Reason (optional)", h("input", { maxlength: "100", value: draft.reason, placeholder: "Vacation, winter rest…", oninput: (e) => (draft.reason = e.target.value) })),
      h("label", { class: "inline" }, h("input", { type: "checkbox", checked: draft.yearly, onchange: (e) => (draft.yearly = e.target.checked) }), "Repeat every year"),
      error,
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "submit",
            onclick: (e) => {
              if (draft.kinds.size === 0) {
                e.preventDefault();
                error.textContent = "Choose watering, fertilizing, or both.";
              }
            },
          },
          "Add pause",
        ),
      ),
    );

    setChildren(root, 
      h("h2", {}, "Pauses"),
      form,
      ...section("Active now", "active"),
      ...section("Coming up", "upcoming"),
      ...section("Past", "past"),
      pauses.length === 0 ? h("p", { class: "hint" }, "No pauses yet.") : null,
    );
  }
  await draw();
  return root;
}

// ---------- Backup ----------

// Storage: how full the database is. Photos are the part that grows.
async function viewStorage() {
  const d = await api("/api/storage");
  const used = d.db_bytes;
  const pct = Math.min(100, (used / d.limit_bytes) * 100);
  const photoTotal = d.photos.photo_bytes + d.photos.thumb_bytes;
  const other = Math.max(0, used - photoTotal);
  const avg = d.photos.count > 0 ? photoTotal / d.photos.count : 0;
  const room = Math.max(0, d.limit_bytes - used);
  const level = pct >= 90 ? "high" : pct >= 70 ? "mid" : "low";
  const stat = (label, value) => [h("dt", {}, label), h("dd", {}, value)];
  return h(
    "div",
    {},
    h("h2", {}, "Storage"),
    h(
      "div",
      { class: "card" },
      h("p", { class: "big-status" }, `${fmtBytes(used)} of ${fmtBytes(d.limit_bytes)} used (${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%)`),
      h("div", { class: `meter meter-${level}`, role: "img", "aria-label": `${Math.round(pct)}% of database storage used` }, h("div", { style: `width:${Math.max(pct, 0.5)}%` })),
      h("p", { class: "hint" }, `${fmtBytes(room)} free on the Cloudflare free plan's ${fmtBytes(d.limit_bytes)} database limit.`),
      avg > 0 ? h("p", { class: "hint" }, `At ${fmtBytes(Math.round(avg))} per photo (including its thumbnail), there is room for about ${Math.floor(room / avg).toLocaleString()} more.`) : null,
      pct >= 80 ? h("p", { class: "error", role: "alert" }, "Getting full. Delete photos you no longer need, or move to a paid plan.") : null,
    ),
    h(
      "div",
      { class: "card" },
      h("h3", {}, "What's using it"),
      h(
        "dl",
        { class: "facts" },
        stat("Photos", `${plural(d.photos.count, "photo")} · ${fmtBytes(photoTotal)}`),
        stat("Full-size", fmtBytes(d.photos.photo_bytes)),
        stat("Thumbnails", fmtBytes(d.photos.thumb_bytes)),
        stat("Everything else", `${fmtBytes(other)} · ${plural(d.rows.plants, "plant")}, ${plural(d.rows.events, "care entry", "care entries")}, ${plural(d.rows.pauses, "pause")}, logins and overhead`),
      ),
    ),
    d.per_plant.length > 0
      ? h(
          "div",
          { class: "card" },
          h("h3", {}, "Photos by plant"),
          d.per_plant.map((p) =>
            h("div", { class: "batch-plant" }, h("a", { class: "plant-link", href: `#/plant/${p.id}` }, p.name), h("span", { class: "hint" }, `${plural(p.photos, "photo")} · ${fmtBytes(p.bytes)}`)),
          ),
        )
      : null,
    h("p", { class: "hint" }, "The size comes from the database itself, so it includes indexes and overhead. Photos are not part of the JSON backup; keep the originals on your phone."),
  );
}

async function viewBackup() {
  const status = h("p", { class: "status", role: "status" });
  const file = h("input", { type: "file", accept: "application/json,.json", onchange: () => (restore.disabled = file.files.length === 0) });
  const restore = h(
    "button",
    {
      type: "button",
      class: "secondary",
      disabled: true,
      onclick: guarded(async () => {
        try {
          const body = JSON.parse(await file.files[0].text());
          const r = await api("/api/import", { method: "POST", body });
          status.textContent = `Restored ${plural(r.plants, "plant")}, ${plural(r.events, "care entry", "care entries")}, and ${plural(r.pauses, "pause")}.`;
          file.value = "";
        } catch (err) {
          status.textContent = err instanceof SyntaxError ? "That file isn't valid JSON." : err.message;
        }
        restore.disabled = file.files.length === 0;
      }),
    },
    "Restore backup",
  );
  return h(
    "div",
    {},
    h("h2", {}, "Backup"),
    h(
      "div",
      { class: "card" },
      h("p", { class: "hint" }, "Download all plants, care history, and pauses as a JSON file. Photos are not included; keep the originals on your phone. Restoring a file adds or updates items by ID, so restoring the same file twice is safe."),
      h(
        "p",
        {},
        h(
          "button",
          {
            type: "button",
            onclick: guarded(async () => {
              const data = await api("/api/export");
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const a = h("a", { href: url, download: `sprinkle-and-sprout-backup-${todayIso()}.json` });
              document.body.append(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              status.textContent = `Downloaded ${plural(data.plants.length, "plant")} and ${plural(data.events.length, "care entry", "care entries")}.`;
            }),
          },
          "Download backup",
        ),
      ),
      field("Restore from a backup file", file),
      h("p", {}, restore),
      status,
    ),
    resetCard(),
  );
}

// Full reset: delete everything, then load the backup. Needs a file and the word RESET.
function resetCard() {
  const status = h("p", { class: "status", role: "status" });
  let backup = null;
  const file = h("input", { type: "file", accept: "application/json,.json", onchange: () => load() });
  const confirmWord = h("input", { placeholder: "RESET", autocomplete: "off", autocapitalize: "characters", oninput: () => refreshButton() });
  const summary = h("p", { class: "hint" });
  const go = h(
    "button",
    {
      type: "button",
      class: "danger-solid",
      disabled: true,
      onclick: guarded(async () => {
        if (!backup) return;
        if (!confirm("Delete everything in the app and restore only what is in this file?")) return;
        try {
          const r = await api("/api/import", { method: "POST", body: { ...backup, replace: true } });
          status.textContent = `Reset done. Restored ${plural(r.plants, "plant")}, ${plural(r.events, "care entry", "care entries")} and ${plural(r.pauses, "pause")}. Removed ${plural(r.removed_plants, "plant")}, ${plural(r.removed_events, "care entry", "care entries")} and ${plural(r.removed_pauses, "pause")} that weren't in the file.`;
          file.value = "";
          confirmWord.value = "";
          backup = null;
          summary.textContent = "";
        } catch (err) {
          status.textContent = `Nothing was changed. ${err.message}`;
        }
        refreshButton();
      }),
    },
    "Delete everything and restore",
  );
  function refreshButton() {
    go.disabled = !backup || confirmWord.value.trim() !== "RESET";
  }
  async function load() {
    backup = null;
    summary.textContent = "";
    status.textContent = "";
    if (file.files.length > 0) {
      try {
        const body = JSON.parse(await file.files[0].text());
        if (!Array.isArray(body.plants) || !Array.isArray(body.events) || !Array.isArray(body.pauses)) throw new Error("That isn't a Sprinkle & Sprout backup.");
        backup = body;
        summary.textContent = `This file has ${plural(body.plants.length, "plant")}, ${plural(body.events.length, "care entry", "care entries")} and ${plural(body.pauses.length, "pause")}. Anything in the app that isn't in the file will be deleted.`;
      } catch (err) {
        status.textContent = err instanceof SyntaxError ? "That file isn't valid JSON." : err.message;
      }
    }
    refreshButton();
  }
  return h(
    "div",
    { class: "card reset-card" },
    h("h3", {}, "Full reset from a backup"),
    h("p", { class: "hint" }, "Deletes every plant, care entry and pause that isn't in the backup file, along with the photos of any plant that is removed. Photos on plants that stay are kept. Use it to undo a mess. Download a backup of the current data first if you might want it back. Logins are not touched."),
    field("Backup file to restore", file),
    summary,
    field("Type RESET to confirm", confirmWord),
    h("p", {}, go),
    status,
  );
}

// ---------- Routing ----------

const views = {
  overview: viewOverview,
  plants: viewPlants,
  history: viewHistory,
  batches: viewBatches,
  pauses: viewPauses,
  backup: viewBackup,
  storage: viewStorage,
  plant: viewPlant,
};
let routeToken = 0;

async function route() {
  const [name = "overview", arg, sub] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  const view = views[name] ?? viewOverview;
  const tab = views[name] ? (name === "plant" ? "plants" : name) : "overview";
  for (const a of document.querySelectorAll("#nav a")) a.setAttribute("aria-current", a.dataset.tab === tab ? "page" : "false");
  const more = $("#nav .more");
  more.open = false;
  more.classList.toggle("active", ["history", "batches", "pauses", "backup", "storage"].includes(tab));
  const token = ++routeToken;
  const root = $("#view");
  setChildren(root, h("p", { class: "hint" }, "Loading…"));
  try {
    const content = await view(arg, sub);
    if (token === routeToken) setChildren(root, content);
  } catch (err) {
    if (err.status === 401) return location.reload();
    if (token === routeToken) setChildren(root, h("p", { class: "error", role: "alert" }, err.status === 404 ? "That page wasn't found." : err.message));
  }
}

window.addEventListener("hashchange", route);
// Close the More menu when tapping anywhere outside it.
document.addEventListener("click", (e) => {
  const more = $("#nav .more");
  if (more.open && !more.contains(e.target)) more.open = false;
});

// ---------- Session and login ----------

function show(id) {
  for (const section of ["login", "app"]) $(`#${section}`).hidden = section !== id;
}

function enterApp() {
  show("app");
  route();
}

$("#logout").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" }).catch(() => {});
  location.reload();
});

$("#step-password").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  $("#login-error").textContent = "";
  try {
    await api("/api/login/password", { method: "POST", body: { username: form.username.value, password: form.password.value } });
    form.hidden = true;
    $("#step-code").hidden = false;
    $("#step-code").code.focus();
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
});

$("#step-code").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  $("#login-error").textContent = "";
  try {
    await api("/api/login/code", { method: "POST", body: { code: form.code.value } });
    form.reset();
    $("#step-password").reset();
    enterApp();
  } catch (err) {
    $("#login-error").textContent = err.message;
    if (/sign in again|password first/.test(err.message)) {
      $("#step-code").hidden = true;
      $("#step-password").hidden = false;
    }
  }
});

$("#back").addEventListener("click", () => {
  $("#step-code").hidden = true;
  $("#step-password").hidden = false;
});

async function boot() {
  const session = await api("/api/session");
  if (session.authenticated) return enterApp();
  show("login");
  $("#step-password").hidden = false;
}

boot().catch((err) => {
  show("login");
  $("#login-error").textContent = err.message;
});
