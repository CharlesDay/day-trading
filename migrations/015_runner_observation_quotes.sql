ALTER TABLE parameter_runner_observation_trades
  ADD COLUMN entry_bid numeric(20, 8),
  ADD COLUMN entry_ask numeric(20, 8),
  ADD COLUMN entry_quote_at timestamptz,
  ADD COLUMN exit_bid numeric(20, 8),
  ADD COLUMN exit_ask numeric(20, 8),
  ADD COLUMN exit_quote_at timestamptz,
  ADD COLUMN spread_pnl numeric(20, 8);
