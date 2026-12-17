// Plant photos and the Storage page numbers. Photos are JPEG blobs in D1 (table plant_photos).
// The browser resizes before upload, so these limits are a safety net, not the normal case.
import type { Result } from "./data";

export const MAX_PHOTO_BYTES = 1_000_000;
export const MAX_THUMB_BYTES = 150_000;
const MAX_UPLOAD_BYTES = MAX_PHOTO_BYTES + MAX_THUMB_BYTES + 100_000; // both files plus form overhead

// D1 free plan: 500 MB per database (D1 counts 1 MB as 1,000,000 bytes).
// If you move to a paid plan, raise this so the Storage page shows the right percentage.
export const DB_LIMIT_BYTES = 500_000_000;

const bad = (error: string, status = 400): Result => ({ status, body: { error } });
const notFound: Result = { status: 404, body: { error: "not found" } };

// JPEG files start with FF D8 FF.
function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

async function plantExists(db: D1Database, id: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 AS ok FROM plants WHERE id = ?").bind(id).first()) !== null;
}

// Newest first. Never reads the image bytes.
export async function listPhotos(db: D1Database, plantId: string): Promise<Result> {
  if (!(await plantExists(db, plantId))) return notFound;
  const { results } = await db
    .prepare("SELECT id, photo_bytes, created_at FROM plant_photos WHERE plant_id = ? ORDER BY created_at DESC, id")
    .bind(plantId)
    .all();
  return { status: 200, body: { photos: results } };
}

// Multipart form with two JPEG files: "photo" (the viewer and download) and "thumb" (the grid).
export async function uploadPhoto(db: D1Database, plantId: string, request: Request): Promise<Result> {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) return bad("that photo is too large", 413);
  if (!(await plantExists(db, plantId))) return notFound;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return bad("invalid request");
  }
  const photo = form.get("photo");
  const thumb = form.get("thumb");
  if (!photo || !thumb || typeof photo === "string" || typeof thumb === "string") return bad("send both a photo and a thumb");
  if (photo.size > MAX_PHOTO_BYTES || thumb.size > MAX_THUMB_BYTES) return bad("that photo is too large", 413);

  const photoBytes = await photo.arrayBuffer();
  const thumbBytes = await thumb.arrayBuffer();
  if (!isJpeg(new Uint8Array(photoBytes)) || !isJpeg(new Uint8Array(thumbBytes))) return bad("photos must be JPEG images");

  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO plant_photos (id, plant_id, photo, thumb, photo_bytes, thumb_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, plantId, photoBytes, thumbBytes, photoBytes.byteLength, thumbBytes.byteLength, new Date().toISOString())
    .run();
  return { status: 201, body: { id } };
}

type PhotoRow = { data: number[] | ArrayBuffer; created_at: string; name: string };

// The image itself. ?size=thumb gives the thumbnail; ?download=1 makes the browser save it as a file.
// A photo never changes once saved, so the browser may keep it (private: not shared caches).
export async function servePhoto(db: D1Database, id: string, url: URL): Promise<Response> {
  const column = url.searchParams.get("size") === "thumb" ? "thumb" : "photo";
  const row = await db
    .prepare(
      `SELECT ph.${column} AS data, ph.created_at, p.name
         FROM plant_photos ph JOIN plants p ON p.id = ph.plant_id WHERE ph.id = ?`,
    )
    .bind(id)
    .first<PhotoRow>();
  if (!row) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });

  // D1 hands blobs back as a list of byte values.
  const bytes = row.data instanceof ArrayBuffer ? row.data : new Uint8Array(row.data);
  const headers: Record<string, string> = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "private, max-age=31536000, immutable",
  };
  if (url.searchParams.get("download") === "1") {
    const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "plant";
    headers["Content-Disposition"] = `attachment; filename="${slug}-${row.created_at.slice(0, 10)}-${id.slice(0, 4)}.jpg"`;
  }
  return new Response(bytes, { status: 200, headers });
}

export async function deletePhoto(db: D1Database, id: string): Promise<Result> {
  const result = await db.prepare("DELETE FROM plant_photos WHERE id = ?").bind(id).run();
  return result.meta.changes > 0 ? { status: 200, body: { ok: true } } : notFound;
}

// Numbers for the Storage page. The size comes from D1 itself (size_after on the last query).
export async function storageStats(db: D1Database): Promise<Result> {
  const [totals, perPlant] = await db.batch([
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM plants) AS plants, (SELECT COUNT(*) FROM care_events) AS events,
              (SELECT COUNT(*) FROM pauses) AS pauses, COUNT(*) AS photos,
              COALESCE(SUM(photo_bytes), 0) AS photo_bytes, COALESCE(SUM(thumb_bytes), 0) AS thumb_bytes
         FROM plant_photos`,
    ),
    db.prepare(
      `SELECT p.id, p.name, COUNT(*) AS photos, SUM(ph.photo_bytes + ph.thumb_bytes) AS bytes
         FROM plant_photos ph JOIN plants p ON p.id = ph.plant_id
        GROUP BY p.id ORDER BY bytes DESC`,
    ),
  ]);
  const t = (totals?.results?.[0] ?? {}) as Record<string, number>;
  return {
    status: 200,
    body: {
      db_bytes: perPlant?.meta?.size_after ?? 0,
      limit_bytes: DB_LIMIT_BYTES,
      rows: { plants: t.plants ?? 0, events: t.events ?? 0, pauses: t.pauses ?? 0 },
      photos: { count: t.photos ?? 0, photo_bytes: t.photo_bytes ?? 0, thumb_bytes: t.thumb_bytes ?? 0 },
      per_plant: perPlant?.results ?? [],
    },
  };
}
