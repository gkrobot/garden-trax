-- Plant photos for quick reference, stored in D1 itself (no R2 bucket, so no payment method needed).
-- The browser shrinks every photo before upload (about 1200px JPEG) and makes a small thumbnail,
-- so each row is a few hundred KB at most. D1 allows 2 MB per row and 500 MB per database on the free plan.
-- Photos are not part of the JSON backup; keep the originals on your phone.
--
-- Run this in the D1 Console (or `npm run db:migrate:remote`) before deploying the code that uses it.
CREATE TABLE plant_photos (
  id          TEXT PRIMARY KEY,
  plant_id    TEXT NOT NULL REFERENCES plants(id),
  photo       BLOB NOT NULL,     -- JPEG, the viewer and download
  thumb       BLOB NOT NULL,     -- JPEG, the grid
  photo_bytes INTEGER NOT NULL,  -- stored so lists and the Storage page never have to read the blobs
  thumb_bytes INTEGER NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_photos_plant ON plant_photos(plant_id, created_at);
