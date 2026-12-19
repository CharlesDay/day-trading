const VERSION_IDS = `SELECT version FROM parameter_runner_versions WHERE mode='paper'
  UNION SELECT version FROM parameter_runner_observation_trades
  UNION SELECT version FROM parameter_runner_evaluations WHERE mode='paper'
  UNION SELECT version FROM parameter_runner WHERE mode='paper'`;

const tradeColumns = `id,version,symbol,entry_at,entry_price,entry_bid,entry_ask,entry_quote_at,
  quantity,exit_at,exit_price,exit_bid,exit_ask,exit_quote_at,pnl,spread_pnl,retired_at,retired_reason`;

const number = value => Number(value ?? 0);
const round = value => Math.round(value * 100) / 100;

async function versionRecord(store, version) {
  const result = await store.query(`SELECT ids.version,s.state,s.values,s.created_at FROM (${VERSION_IDS}) ids
    LEFT JOIN parameter_runner_versions s ON s.mode='paper' AND s.version=ids.version
    WHERE ids.version=$1`, [version]);
  return result.rows[0] ?? null;
}

export async function listRunnerObservationVersions(store, limit = 20) {
  const result = await store.query(`WITH ids AS (${VERSION_IDS}),
    trades AS (SELECT version,count(*) FILTER (WHERE exit_at IS NOT NULL)::int AS completed,
      count(*) FILTER (WHERE exit_at IS NULL AND retired_at IS NULL)::int AS open,
      count(*) FILTER (WHERE retired_at IS NOT NULL)::int AS retired,
      count(*) FILTER (WHERE spread_pnl IS NOT NULL)::int AS spread_priced,
      COALESCE(sum(pnl),0) AS realized_pnl,COALESCE(sum(spread_pnl),0) AS spread_pnl,
      min(entry_at) AS first_entry_at,max(exit_at) AS last_exit_at
      FROM parameter_runner_observation_trades GROUP BY version),
    evaluations AS (SELECT version,count(*)::int AS evaluations,min(created_at) AS first_evaluation_at
      FROM parameter_runner_evaluations WHERE mode='paper' GROUP BY version)
    SELECT ids.version,s.state,s.values,
      COALESCE(s.created_at,e.first_evaluation_at,t.first_entry_at) AS created_at,
      COALESCE(t.completed,0) AS completed,COALESCE(t.open,0) AS open,
      COALESCE(t.retired,0) AS retired,
      COALESCE(t.spread_priced,0) AS spread_priced,
      COALESCE(t.realized_pnl,0) AS realized_pnl,COALESCE(t.spread_pnl,0) AS spread_pnl,
      COALESCE(e.evaluations,0) AS evaluations,t.first_entry_at,t.last_exit_at
    FROM ids LEFT JOIN parameter_runner_versions s ON s.mode='paper' AND s.version=ids.version
    LEFT JOIN trades t ON t.version=ids.version LEFT JOIN evaluations e ON e.version=ids.version
    ORDER BY ids.version DESC LIMIT $1`, [limit]);
  return result.rows.map(row => ({ version: row.version, state: row.state, values: row.values,
    createdAt: row.created_at, completed: number(row.completed), open: number(row.open),
    retired: number(row.retired),
    spreadPriced: number(row.spread_priced), realizedPnl: number(row.realized_pnl),
    spreadPnl: number(row.spread_pnl), evaluations: number(row.evaluations),
    firstEntryAt: row.first_entry_at, lastExitAt: row.last_exit_at }));
}

export async function runnerObservationReport(store, version, { limit = 50, offset = 0 } = {}) {
  const snapshot = await versionRecord(store, version);
  if (!snapshot) return null;
  const totals = await store.query(`WITH closed AS (
      SELECT id,exit_at,entry_at,pnl,spread_pnl,
        sum(pnl) OVER (ORDER BY exit_at,id ROWS UNBOUNDED PRECEDING) AS cumulative
      FROM parameter_runner_observation_trades WHERE version=$1 AND exit_at IS NOT NULL
    ), drawdowns AS (
      SELECT *,greatest(0,max(cumulative) OVER (ORDER BY exit_at,id ROWS UNBOUNDED PRECEDING)) AS peak
      FROM closed
    ) SELECT count(*)::int AS completed,
      count(*) FILTER (WHERE pnl > 0)::int AS wins,
      count(*) FILTER (WHERE pnl < 0)::int AS losses,
      count(*) FILTER (WHERE pnl = 0)::int AS breakeven,
      count(*) FILTER (WHERE spread_pnl IS NOT NULL)::int AS spread_priced,
      COALESCE(sum(pnl),0) AS realized_pnl,
      COALESCE(sum(spread_pnl),0) AS spread_pnl,
      COALESCE(sum(pnl) FILTER (WHERE pnl > 0),0) AS gross_profit,
      COALESCE(-sum(pnl) FILTER (WHERE pnl < 0),0) AS gross_loss,
      COALESCE(max(peak-cumulative),0) AS max_drawdown_usd,
      min(entry_at) AS first_entry_at,max(exit_at) AS last_exit_at
      FROM drawdowns`, [version]);
  const open = (await store.query(`SELECT ${tradeColumns} FROM parameter_runner_observation_trades
    WHERE version=$1 AND exit_at IS NULL AND retired_at IS NULL ORDER BY id DESC LIMIT 1`, [version])).rows[0] ?? null;
  const retired = number((await store.query(`SELECT count(*)::int AS count FROM parameter_runner_observation_trades
    WHERE version=$1 AND retired_at IS NOT NULL`, [version])).rows[0].count);
  const daily = await store.query(`SELECT to_char(exit_at AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS day,
    count(*)::int AS completed,count(*) FILTER (WHERE pnl > 0)::int AS wins,
    COALESCE(sum(pnl),0) AS realized_pnl,
    count(*) FILTER (WHERE spread_pnl IS NOT NULL)::int AS spread_priced,
    COALESCE(sum(spread_pnl),0) AS spread_pnl
    FROM parameter_runner_observation_trades WHERE version=$1 AND exit_at IS NOT NULL
    GROUP BY 1 ORDER BY day DESC LIMIT 90`, [version]);
  const ledger = await store.query(`SELECT ${tradeColumns} FROM parameter_runner_observation_trades
    WHERE version=$1 ORDER BY id DESC LIMIT $2 OFFSET $3`, [version, limit, offset]);
  const activity = await store.query(`SELECT count(*)::int AS evaluations,
    count(*) FILTER (WHERE action='BUY')::int AS buys,
    count(*) FILTER (WHERE action='CLOSE_POSITION')::int AS closes,
    count(*) FILTER (WHERE action='HOLD')::int AS holds,
    count(*) FILTER (WHERE outcome='error')::int AS errors,
    count(*) FILTER (WHERE signal_id IS NOT NULL)::int AS paper_signals,
    min(bar_at) AS first_bar_at,max(bar_at) AS last_bar_at
    FROM parameter_runner_evaluations WHERE mode='paper' AND version=$1`, [version]);
  const reasons = await store.query(`SELECT action,outcome,reason,count(*)::int AS count
    FROM parameter_runner_evaluations WHERE mode='paper' AND version=$1
    GROUP BY action,outcome,reason ORDER BY count DESC,action,reason LIMIT 8`, [version]);
  const total = totals.rows[0];
  const completed = number(total.completed), wins = number(total.wins), grossLoss = number(total.gross_loss);
  return { version, state: snapshot.state, values: snapshot.values, createdAt: snapshot.created_at,
    summary: { completed, wins, losses: number(total.losses), breakeven: number(total.breakeven),
      open: Boolean(open), retired, realizedPnl: number(total.realized_pnl), spreadPnl: number(total.spread_pnl),
      spreadPriced: number(total.spread_priced), grossProfit: number(total.gross_profit), grossLoss,
      averagePnl: completed ? round(number(total.realized_pnl) / completed) : null,
      winRatePct: completed ? round(wins / completed * 100) : null,
      profitFactor: grossLoss > 0 ? round(number(total.gross_profit) / grossLoss) : null,
      maxDrawdownUsd: number(total.max_drawdown_usd), firstEntryAt: total.first_entry_at,
      lastExitAt: total.last_exit_at },
    open, daily: daily.rows.reverse().map(row => ({ day: row.day, completed: number(row.completed),
      wins: number(row.wins), realizedPnl: number(row.realized_pnl),
      spreadPriced: number(row.spread_priced), spreadPnl: number(row.spread_pnl) })),
    activity: { evaluations: number(activity.rows[0].evaluations), buys: number(activity.rows[0].buys),
      closes: number(activity.rows[0].closes), holds: number(activity.rows[0].holds),
      errors: number(activity.rows[0].errors), paperSignals: number(activity.rows[0].paper_signals),
      firstBarAt: activity.rows[0].first_bar_at, lastBarAt: activity.rows[0].last_bar_at,
      reasons: reasons.rows.map(row => ({ ...row, count: number(row.count) })) },
    trades: ledger.rows, totalTrades: completed + retired + (open ? 1 : 0), limit, offset };
}

const csvCell = value => `"${(value instanceof Date ? value.toISOString() : String(value ?? '')).replaceAll('"', '""')}"`;
export async function runnerObservationCsv(store, version) {
  if (!(await versionRecord(store, version))) return null;
  const columns = ['id','version','symbol','entry_at','entry_price','entry_bid','entry_ask','entry_quote_at',
    'quantity','exit_at','exit_price','exit_bid','exit_ask','exit_quote_at','pnl','spread_pnl','retired_at','retired_reason'];
  const result = await store.query(`SELECT ${tradeColumns} FROM parameter_runner_observation_trades
    WHERE version=$1 ORDER BY id ASC LIMIT 10001`, [version]);
  if (result.rows.length > 10000) throw new Error('Observation CSV exceeds 10,000 trades');
  return [columns.join(','), ...result.rows.map(row => columns.map(key => csvCell(row[key])).join(','))].join('\n') + '\n';
}
