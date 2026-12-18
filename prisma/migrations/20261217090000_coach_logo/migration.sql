-- The coach's logo gets a column of its own: in the settings JSON it was read and parsed with
-- every page. What was there moves over; the settings keep "stored" in its place, which says
-- there is one to show in Settings and to draw in exports.
ALTER TABLE "Coach" ADD COLUMN "logo" TEXT;
UPDATE "Coach"
SET "logo" = json_extract("settings", '$.branding.logo'),
    "settings" = json_set("settings", '$.branding.logo', 'stored')
WHERE json_valid("settings") AND json_extract("settings", '$.branding.logo') LIKE 'data:%';
