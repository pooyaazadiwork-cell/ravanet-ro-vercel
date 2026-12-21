-- Ravanet Second Brain v1: user-curated links between confirmed memories.
ALTER TABLE ro.memory_items ADD CONSTRAINT memory_items_id_user_unique UNIQUE(id,user_id);

CREATE TABLE ro.memory_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  source_memory_id UUID NOT NULL,
  target_memory_id UUID NOT NULL,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('related_to','supports','contrasts_with','evolves_from','about_goal')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (source_memory_id,user_id) REFERENCES ro.memory_items(id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (target_memory_id,user_id) REFERENCES ro.memory_items(id,user_id) ON DELETE CASCADE,
  UNIQUE(user_id,source_memory_id,target_memory_id,relation_type),
  CHECK(source_memory_id<>target_memory_id)
);
CREATE INDEX memory_links_user_created_idx ON ro.memory_links(user_id,created_at DESC);
CREATE INDEX memory_links_source_idx ON ro.memory_links(user_id,source_memory_id);
CREATE INDEX memory_links_target_idx ON ro.memory_links(user_id,target_memory_id);

ALTER TABLE ro.memory_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.memory_links FORCE ROW LEVEL SECURITY;
CREATE POLICY memory_links_user_isolation ON ro.memory_links
  USING(user_id=ro.current_user_id()) WITH CHECK(user_id=ro.current_user_id());

COMMENT ON TABLE ro.memory_links IS 'User-curated relationships between confirmed, normal-sensitivity memories; not an AI-generated psychological profile.';
