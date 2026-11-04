-- Menu items from module manifests (Documentation §11). Global, like the rest of the
-- catalog. Replaced wholesale on each manifest sync: a menu has no history to keep.
CREATE TABLE platform.navigation_item (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id  uuid NOT NULL REFERENCES platform.module (id),
  code       text NOT NULL,
  label      text NOT NULL,
  route      text NOT NULL,
  feature_id uuid NOT NULL REFERENCES platform.feature (id),
  permission text NOT NULL REFERENCES platform.permission (code),
  position   int NOT NULL,
  UNIQUE (module_id, code)
);
