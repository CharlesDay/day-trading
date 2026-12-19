ALTER TABLE operation_incidents
  ADD COLUMN opened_notified_at timestamptz,
  ADD COLUMN resolved_notified_at timestamptz;
