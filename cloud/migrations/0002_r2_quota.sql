CREATE TABLE IF NOT EXISTS r2_objects (
	object_key TEXT PRIMARY KEY,
	size_bytes INTEGER NOT NULL,
	content_type TEXT,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS r2_monthly_usage (
	month TEXT PRIMARY KEY,
	class_a_ops INTEGER NOT NULL DEFAULT 0,
	class_b_ops INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL
);
