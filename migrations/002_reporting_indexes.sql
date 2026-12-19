CREATE INDEX snapshots_mode_kind_time ON snapshots(mode, kind, created_at DESC);
CREATE INDEX fills_mode_order ON fills(mode, broker_order_id);
CREATE INDEX orders_mode_broker ON orders(mode, broker_id);
CREATE INDEX decisions_signal ON decisions(signal_id);
CREATE INDEX risk_signal ON risk_evaluations(signal_id);
CREATE INDEX order_events_client ON order_events(client_id);
