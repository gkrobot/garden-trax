// Plants, care events, and pauses: validation, queries, and backup.
import { addDays, careStatus, expandPauses, KINDS, SOON_DAYS, type Kind, type PauseRow } from "./schedule";

export type Json = Record<string, unknown>;
export type Result = { status: number; body: Json };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BATCH = 100;

function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Required text: trimmed, 1..max characters.
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

// Optional text: "" when missing, null when it isn't a string or is too long.
function optional(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : null;
}

function interval(value: unknown): { ok: true; value: number | null } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 3650 ? { ok: true, value: n } : { ok: false };
}

function isKind(value: unknown): value is Kind {
  return typeof value === "string" && (KINDS as string[]).includes(value);
}

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value)];
  if (ids.length > MAX_BATCH || !ids.every((v) => typeof v === "string" && v.length > 0 && v.length <= 100)) return null;
  return ids as string[];
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

function newId(): string {
  return crypto.randomUUID();
}

const bad = (error: string): Result => ({ status: 400, body: { error } });
const notFound: Result = { status: 404, body: { error: "not found" } };

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

// The browser sends its own local date as ?today=, so "today" matches the person's day, not UTC.
export function todayFrom(url: URL): string {
  const value = url.searchParams.get("today");
  return isValidDate(value) ? value : utcToday();
}

// ---------- Plants ----------

type PlantFields = {
  name: string;
  location: string;
  light: string;
  soil: string;
  pruning: string;
  notes: string;
  fert_ratio: string;
  fert_form: string;
  fert_strength: string;
  fert_every_days: number | null;
  water_every_days: number | null;
};
type PlantRow = PlantFields & { id: string };
type LastRow = { plant_id: string; kind: Kind; last_on: string };

const PLANT_COLUMNS =
  "id, name, location, light, soil, pruning, notes, fert_ratio, fert_form, fert_strength, fert_every_days, water_every_days";

function checkPlant(fields: Json): { error: string } | PlantFields {
  const name = text(fields.name, 60);
  if (!name) return { error: "name is required (up to 60 characters)" };
  const location = optional(fields.location, 40);
  const light = optional(fields.light, 300);
  const soil = optional(fields.soil, 300);
  const pruning = optional(fields.pruning, 1000);
  const notes = optional(fields.notes, 2000);
  const ratio = optional(fields.fert_ratio, 30);
  const form = optional(fields.fert_form, 30);
  const strength = optional(fields.fert_strength, 30);
  if ([location, light, soil, pruning, notes, ratio, form, strength].includes(null)) {
    return { error: "one of the text fields is too long" };
  }
  const fert = interval(fields.fert_every_days);
  const water = interval(fields.water_every_days);
  if (!fert.ok || !water.ok) return { error: "days between care must be a whole number from 1 to 3650, or empty" };
  return {
    name,
    location: location!,
    light: light!,
    soil: soil!,
    pruning: pruning!,
    notes: notes!,
    fert_ratio: ratio!,
    fert_form: form!,
    fert_strength: strength!,
    fert_every_days: fert.value,
    water_every_days: water.value,
  };
}

function plantValues(p: PlantFields): unknown[] {
  return [
    p.name, p.location, p.light, p.soil, p.pruning, p.notes,
    p.fert_ratio, p.fert_form, p.fert_strength, p.fert_every_days, p.water_every_days,
  ];
}

// Adds water/fertilize status to each plant.
function withCare(plants: PlantRow[], last: LastRow[], pauses: PauseRow[], today: string) {
  return plants.map((p) => {
    const mine = pauses.filter((x) => x.plant_id === null || x.plant_id === p.id);
    const care = (kind: Kind, every: number | null) =>
      careStatus(
        last.find((l) => l.plant_id === p.id && l.kind === kind)?.last_on ?? null,
        every,
        expandPauses(mine.filter((x) => x.kind === kind), today),
        today,
        SOON_DAYS[kind],
      );
    return { ...p, water: care("water", p.water_every_days), fertilize: care("fertilize", p.fert_every_days) };
  });
}

export async function listPlants(db: D1Database, today: string): Promise<Result> {
  const [plants, last, pauses, photos] = await Promise.all([
    db.prepare(`SELECT ${PLANT_COLUMNS} FROM plants ORDER BY name COLLATE NOCASE`).all<PlantRow>(),
    db.prepare("SELECT plant_id, kind, MAX(done_on) AS last_on FROM care_events GROUP BY plant_id, kind").all<LastRow>(),
    db.prepare("SELECT id, kind, plant_id, start_on, end_on, yearly, reason FROM pauses").all<PauseRow>(),
    // The newest photo per plant (same order as the plant page), for the thumbnail on the plant list. Reads no image bytes.
    db
      .prepare(
        `SELECT p.id AS plant_id,
                (SELECT ph.id FROM plant_photos ph WHERE ph.plant_id = p.id ORDER BY ph.created_at DESC, ph.id LIMIT 1) AS photo_id
           FROM plants p`,
      )
      .all<{ plant_id: string; photo_id: string | null }>(),
  ]);
  const latestPhoto = new Map(photos.results.map((r) => [r.plant_id, r.photo_id]));
  const withPhoto = withCare(plants.results, last.results, pauses.results, today).map((p) => ({ ...p, latest_photo_id: latestPhoto.get(p.id) ?? null }));
  return { status: 200, body: { today, plants: withPhoto } };
}

export async function getPlant(db: D1Database, id: string, today: string): Promise<Result> {
  const plant = await db.prepare(`SELECT ${PLANT_COLUMNS} FROM plants WHERE id = ?`).bind(id).first<PlantRow>();
  if (!plant) return notFound;
  const [last, pauses, events] = await Promise.all([
    db
      .prepare("SELECT plant_id, kind, MAX(done_on) AS last_on FROM care_events WHERE plant_id = ? GROUP BY kind")
      .bind(id)
      .all<LastRow>(),
    db
      .prepare(
        `SELECT id, kind, plant_id, start_on, end_on, yearly, reason FROM pauses
          WHERE plant_id IS NULL OR plant_id = ? ORDER BY start_on`,
      )
      .bind(id)
      .all<PauseRow>(),
    db
      .prepare(
        `SELECT id, plant_id, kind, done_on, notes FROM care_events
          WHERE plant_id = ? ORDER BY done_on DESC, created_at DESC LIMIT 300`,
      )
      .bind(id)
      .all(),
  ]);
  const [withStatus] = withCare([plant], last.results, pauses.results, today);
  return {
    status: 200,
    body: {
      today,
      plant: withStatus,
      events: events.results,
      pauses: pauses.results.map((p) => pauseView(p, today)),
    },
  };
}

export async function createPlant(db: D1Database, fields: Json): Promise<Result> {
  const checked = checkPlant(fields);
  if ("error" in checked) return bad(checked.error);
  const id = newId();
  try {
    await db
      .prepare(
        `INSERT INTO plants (id, name, location, light, soil, pruning, notes, fert_ratio, fert_form, fert_strength,
                             fert_every_days, water_every_days, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, ...plantValues(checked), new Date().toISOString())
      .run();
  } catch (err) {
    if (isUniqueViolation(err)) return { status: 409, body: { error: "a plant with that name already exists" } };
    throw err;
  }
  return { status: 201, body: { id } };
}

export async function updatePlant(db: D1Database, id: string, fields: Json): Promise<Result> {
  const checked = checkPlant(fields);
  if ("error" in checked) return bad(checked.error);
  try {
    const result = await db
      .prepare(
        `UPDATE plants SET name = ?, location = ?, light = ?, soil = ?, pruning = ?, notes = ?, fert_ratio = ?,
                fert_form = ?, fert_strength = ?, fert_every_days = ?, water_every_days = ? WHERE id = ?`,
      )
      .bind(...plantValues(checked), id)
      .run();
    if (result.meta.changes === 0) return notFound;
  } catch (err) {
    if (isUniqueViolation(err)) return { status: 409, body: { error: "a plant with that name already exists" } };
    throw err;
  }
  return { status: 200, body: { ok: true } };
}

// Removes the plant along with its care history, its own pauses, and its photos.
export async function deletePlant(db: D1Database, id: string): Promise<Result> {
  await db.batch([
    db.prepare("DELETE FROM plant_photos WHERE plant_id = ?").bind(id),
    db.prepare("DELETE FROM care_events WHERE plant_id = ?").bind(id),
    db.prepare("DELETE FROM pauses WHERE plant_id = ?").bind(id),
    db.prepare("DELETE FROM plants WHERE id = ?").bind(id),
  ]);
  return { status: 200, body: { ok: true } };
}

// ---------- Care events ----------

async function existingPlantIds(db: D1Database, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const marks = ids.map(() => "?").join(",");
  const { results } = await db.prepare(`SELECT id FROM plants WHERE id IN (${marks})`).bind(...ids).all<{ id: string }>();
  return new Set(results.map((r) => r.id));
}

// Logs one kind of care for one or more plants on one date.
export async function createEvents(db: D1Database, fields: Json): Promise<Result> {
  const ids = idList(fields.plant_ids);
  if (!ids || ids.length === 0) return bad(`plant_ids must list 1 to ${MAX_BATCH} plants`);
  if (!isKind(fields.kind)) return bad("kind must be water or fertilize");
  if (!isValidDate(fields.done_on)) return bad("done_on must be a real date (YYYY-MM-DD)");
  if (fields.done_on > addDays(utcToday(), 1)) return bad("that date is in the future");
  const notes = optional(fields.notes, 200);
  if (notes === null) return bad("notes can be up to 200 characters");
  const found = await existingPlantIds(db, ids);
  if (ids.some((id) => !found.has(id))) return bad("unknown plant");

  const now = new Date().toISOString();
  await db.batch(
    ids.map((plantId) =>
      db
        .prepare("INSERT INTO care_events (id, plant_id, kind, done_on, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(newId(), plantId, fields.kind, fields.done_on, notes, now),
    ),
  );
  return { status: 201, body: { created: ids.length } };
}

export async function listEvents(db: D1Database, url: URL): Promise<Result> {
  const plant = url.searchParams.get("plant");
  const kind = url.searchParams.get("kind");
  if (kind !== null && !isKind(kind)) return bad("kind must be water or fertilize");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 500, 1), 1000);
  const { results } = await db
    .prepare(
      `SELECT e.id, e.plant_id, p.name AS plant_name, e.kind, e.done_on, e.notes
         FROM care_events e JOIN plants p ON p.id = e.plant_id
        WHERE (?1 IS NULL OR e.plant_id = ?1) AND (?2 IS NULL OR e.kind = ?2)
        ORDER BY e.done_on DESC, e.created_at DESC LIMIT ?3`,
    )
    .bind(plant, kind, limit)
    .all();
  return { status: 200, body: { events: results } };
}

export async function updateEvent(db: D1Database, id: string, fields: Json): Promise<Result> {
  if (!isKind(fields.kind)) return bad("kind must be water or fertilize");
  if (!isValidDate(fields.done_on)) return bad("done_on must be a real date (YYYY-MM-DD)");
  if (fields.done_on > addDays(utcToday(), 1)) return bad("that date is in the future");
  const notes = optional(fields.notes, 200);
  if (notes === null) return bad("notes can be up to 200 characters");
  const result = await db
    .prepare("UPDATE care_events SET kind = ?, done_on = ?, notes = ? WHERE id = ?")
    .bind(fields.kind, fields.done_on, notes, id)
    .run();
  return result.meta.changes === 0 ? notFound : { status: 200, body: { ok: true } };
}

export async function deleteEvent(db: D1Database, id: string): Promise<Result> {
  await db.prepare("DELETE FROM care_events WHERE id = ?").bind(id).run();
  return { status: 200, body: { ok: true } };
}

// ---------- Pauses ----------

// Adds yearly as a boolean plus where the pause stands today. For a yearly pause, current_start and
// current_end are the occurrence that is active now, or else the next one.
function pauseView<T extends PauseRow>(row: T, today: string) {
  const ranges = expandPauses([row], today);
  const active = ranges.find((r) => r.start <= today && today <= r.end);
  const upcoming = ranges.filter((r) => r.start > today).sort((a, b) => a.start.localeCompare(b.start))[0];
  const past = ranges.filter((r) => r.end < today).sort((a, b) => b.end.localeCompare(a.end))[0];
  const shown = active ?? upcoming ?? past ?? ranges[0];
  const state = active ? "active" : upcoming ? "upcoming" : "past";
  return { ...row, yearly: row.yearly === 1, state, current_start: shown.start, current_end: shown.end };
}

export async function listPauses(db: D1Database, today: string): Promise<Result> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.kind, s.plant_id, p.name AS plant_name, s.start_on, s.end_on, s.yearly, s.reason
         FROM pauses s LEFT JOIN plants p ON p.id = s.plant_id
        ORDER BY s.start_on, s.created_at`,
    )
    .all<PauseRow & { plant_name: string | null }>();
  return { status: 200, body: { today, pauses: results.map((r) => pauseView(r, today)) } };
}

function checkPauseDates(fields: Json): { error: string } | { start_on: string; end_on: string; yearly: number; reason: string } {
  if (!isValidDate(fields.start_on) || !isValidDate(fields.end_on)) return { error: "start and end must be real dates" };
  if (fields.end_on < fields.start_on) return { error: "the end date can't be before the start date" };
  const reason = optional(fields.reason, 100);
  if (reason === null) return { error: "reason can be up to 100 characters" };
  return { start_on: fields.start_on, end_on: fields.end_on, yearly: fields.yearly === true ? 1 : 0, reason };
}

// kinds: which care to pause (independent). plant_ids: empty or missing = every plant.
export async function createPauses(db: D1Database, fields: Json): Promise<Result> {
  const kinds = Array.isArray(fields.kinds) ? [...new Set(fields.kinds)] : [];
  if (kinds.length === 0 || !kinds.every(isKind)) return bad("choose watering, fertilizing, or both");
  const plantIds = fields.plant_ids === undefined ? [] : idList(fields.plant_ids);
  if (!plantIds) return bad(`choose up to ${MAX_BATCH} plants, or leave empty for all plants`);
  const checked = checkPauseDates(fields);
  if ("error" in checked) return bad(checked.error);
  const found = await existingPlantIds(db, plantIds);
  if (plantIds.some((id) => !found.has(id))) return bad("unknown plant");

  const targets: (string | null)[] = plantIds.length > 0 ? plantIds : [null];
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  for (const kind of kinds as Kind[]) {
    for (const plantId of targets) {
      statements.push(
        db
          .prepare(
            `INSERT INTO pauses (id, kind, plant_id, start_on, end_on, yearly, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(newId(), kind, plantId, checked.start_on, checked.end_on, checked.yearly, checked.reason, now),
      );
    }
  }
  await db.batch(statements);
  return { status: 201, body: { created: statements.length } };
}

export async function updatePause(db: D1Database, id: string, fields: Json): Promise<Result> {
  const checked = checkPauseDates(fields);
  if ("error" in checked) return bad(checked.error);
  const result = await db
    .prepare("UPDATE pauses SET start_on = ?, end_on = ?, yearly = ?, reason = ? WHERE id = ?")
    .bind(checked.start_on, checked.end_on, checked.yearly, checked.reason, id)
    .run();
  return result.meta.changes === 0 ? notFound : { status: 200, body: { ok: true } };
}

export async function deletePause(db: D1Database, id: string): Promise<Result> {
  await db.prepare("DELETE FROM pauses WHERE id = ?").bind(id).run();
  return { status: 200, body: { ok: true } };
}

// ---------- Backup ----------

const MAX_BACKUP_ROWS = 20000;
const BACKUP_FORMAT = "garden-trax-backup";

function backupId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 100 ? value : null;
}

// Everything in one JSON document, in the format importData reads back.
export async function exportData(db: D1Database): Promise<Result> {
  const [plants, events, pauses] = await Promise.all([
    db.prepare(`SELECT ${PLANT_COLUMNS} FROM plants ORDER BY rowid`).all(),
    db.prepare("SELECT id, plant_id, kind, done_on, notes FROM care_events ORDER BY done_on, rowid").all(),
    db.prepare("SELECT id, kind, plant_id, start_on, end_on, yearly, reason FROM pauses ORDER BY rowid").all(),
  ]);
  return {
    status: 200,
    body: {
      format: BACKUP_FORMAT,
      version: 1,
      exported_at: new Date().toISOString(),
      plants: plants.results,
      events: events.results,
      pauses: pauses.results,
    },
  };
}

// Adds or updates plants, events, and pauses by ID. Safe to run more than once.
// With body.replace === true it is a full reset: anything not in the backup is deleted first.
// Everything runs in one batch, so a bad row changes nothing.
export async function importData(db: D1Database, body: Json): Promise<Result> {
  if (body.format !== BACKUP_FORMAT || body.version !== 1) {
    return bad(`this isn't a garden-trax backup (format ${BACKUP_FORMAT}, version 1)`);
  }
  if (!Array.isArray(body.plants) || !Array.isArray(body.events) || !Array.isArray(body.pauses)) {
    return bad("backup must include plants, events, and pauses lists");
  }
  const plants = body.plants as Json[];
  const events = body.events as Json[];
  const pauses = body.pauses as Json[];
  if (plants.length + events.length + pauses.length > MAX_BACKUP_ROWS) return bad("backup is too large");

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const replace = body.replace === true;

  if (replace) {
    // Ids are passed as one JSON list, so the number of rows can't hit SQLite's variable limit.
    // Children go first so the plant deletes don't trip the foreign keys.
    const ids = (rows: Json[]) => JSON.stringify(rows.map((r) => r?.id).filter((id) => typeof id === "string"));
    // Photos aren't in backups: they go only with the plants that are removed, and stay on plants that remain.
    statements.push(
      db.prepare("DELETE FROM plant_photos WHERE plant_id NOT IN (SELECT value FROM json_each(?))").bind(ids(plants)),
      db.prepare("DELETE FROM care_events WHERE id NOT IN (SELECT value FROM json_each(?))").bind(ids(events)),
      db.prepare("DELETE FROM pauses WHERE id NOT IN (SELECT value FROM json_each(?))").bind(ids(pauses)),
      db.prepare("DELETE FROM plants WHERE id NOT IN (SELECT value FROM json_each(?))").bind(ids(plants)),
    );
  }

  for (const p of plants) {
    const id = backupId(p?.id);
    const checked = checkPlant(p ?? {});
    if (!id || "error" in checked) return bad("each plant needs an id and a valid name and fields");
    statements.push(
      db
        .prepare(
          `INSERT INTO plants (id, name, location, light, soil, pruning, notes, fert_ratio, fert_form, fert_strength,
                               fert_every_days, water_every_days, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, location = excluded.location, light = excluded.light,
             soil = excluded.soil, pruning = excluded.pruning, notes = excluded.notes,
             fert_ratio = excluded.fert_ratio, fert_form = excluded.fert_form,
             fert_strength = excluded.fert_strength, fert_every_days = excluded.fert_every_days,
             water_every_days = excluded.water_every_days`,
        )
        .bind(id, ...plantValues(checked), now),
    );
  }

  for (const e of events) {
    const id = backupId(e?.id);
    const plantId = backupId(e?.plant_id);
    const notes = optional(e?.notes, 200);
    if (!id || !plantId || !isKind(e?.kind) || !isValidDate(e?.done_on) || notes === null) {
      return bad("each event needs an id, a plant_id, a kind, and a real done_on date");
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO care_events (id, plant_id, kind, done_on, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET plant_id = excluded.plant_id, kind = excluded.kind,
             done_on = excluded.done_on, notes = excluded.notes`,
        )
        .bind(id, plantId, e.kind, e.done_on, notes, now),
    );
  }

  for (const s of pauses) {
    const id = backupId(s?.id);
    const plantId = s?.plant_id === null || s?.plant_id === undefined ? null : backupId(s.plant_id);
    const dates = checkPauseDates({ ...s, yearly: s?.yearly === true || s?.yearly === 1 });
    if (!id || !isKind(s?.kind) || (s?.plant_id != null && !plantId) || "error" in dates) {
      return bad("each pause needs an id, a kind, real start and end dates, and a plant_id or null");
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO pauses (id, kind, plant_id, start_on, end_on, yearly, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, plant_id = excluded.plant_id,
             start_on = excluded.start_on, end_on = excluded.end_on, yearly = excluded.yearly,
             reason = excluded.reason`,
        )
        .bind(id, s.kind, plantId, dates.start_on, dates.end_on, dates.yearly, dates.reason, now),
    );
  }

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (err) {
    if (isUniqueViolation(err)) return bad("a plant name in the backup is already used by a different plant");
    if (err instanceof Error && /FOREIGN KEY constraint failed/i.test(err.message)) {
      return bad("an event or pause points to a plant that isn't in the backup or the database");
    }
    throw err;
  }
  const removed = (i: number) => (replace ? (results[i]?.meta?.changes ?? 0) : 0);
  return {
    status: 200,
    body: {
      ok: true,
      plants: plants.length,
      events: events.length,
      pauses: pauses.length,
      replaced: replace,
      removed_plants: removed(3),
      removed_events: removed(1),
      removed_pauses: removed(2),
    },
  };
}
