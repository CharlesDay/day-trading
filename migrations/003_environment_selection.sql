CREATE TABLE environment_selection (
  id integer PRIMARY KEY CHECK (id = 1),
  active_mode text NOT NULL CHECK (active_mode IN ('paper','live')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO environment_selection(id,active_mode) VALUES(1,'paper');
