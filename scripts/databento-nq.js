import { createWriteStream } from "node:fs";
import { access, rename, unlink } from "node:fs/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";

const endpoint = "https://hist.databento.com/v0";

export const nqRequest = Object.freeze({
  dataset: "GLBX.MDP3",
  symbols: "NQ.v.0",
  schema: "ohlcv-1m",
  stype_in: "continuous",
  start: "2020-01-01T00:00:00Z",
  end: "2026-11-28T00:00:00Z",
});

function apiKey() {
  const key = process.env.DATABENTO_API_KEY;
  if (!/^db-[A-Za-z0-9_-]{29}$/.test(key ?? "")) {
    throw new Error(
      "DATABENTO_API_KEY must be a valid 32-character Databento key",
    );
  }
  return key;
}

async function request(method, extra = {}) {
  const body = new URLSearchParams({ ...nqRequest, ...extra });
  const response = await fetch(`${endpoint}/${method}`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${apiKey()}:`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(
      `Databento ${method} failed with ${response.status}: ${detail}`,
    );
  }
  return response;
}

export async function estimatedCost() {
  const response = await request("metadata.get_cost");
  const cost = Number(await response.json());
  if (!Number.isFinite(cost) || cost < 0)
    throw new Error("Invalid cost response");
  return cost;
}

export async function download(path, maxCost) {
  if (!(Number.isFinite(maxCost) && maxCost >= 0)) {
    throw new Error("--max-cost is required for a download");
  }
  const partial = `${path}.partial`;
  for (const candidate of [path, partial]) {
    await access(candidate).then(
      () => {
        throw new Error(`${candidate} already exists`);
      },
      (error) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
  }
  const cost = await estimatedCost();
  if (cost > maxCost) {
    throw new Error(
      `Estimated cost $${cost.toFixed(2)} exceeds $${maxCost.toFixed(2)}`,
    );
  }
  const response = await request("timeseries.get_range", {
    encoding: "csv",
    compression: "none",
    pretty_px: "true",
    pretty_ts: "true",
    map_symbols: "true",
  });
  if (!response.body)
    throw new Error("Databento returned an empty response body");
  try {
    await response.body.pipeTo(
      Writable.toWeb(createWriteStream(partial, { flags: "wx" })),
    );
    await rename(partial, path);
  } catch (error) {
    await unlink(partial).catch(() => {});
    throw error;
  }
  return cost;
}

if (import.meta.main) {
  const {
    values,
    positionals: [command],
  } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", default: "data/nq-databento-2020-2026.csv" },
      "max-cost": { type: "string" },
    },
  });
  if (command === "cost") {
    console.log(
      JSON.stringify(
        { estimatedCostUsd: await estimatedCost(), ...nqRequest },
        null,
        2,
      ),
    );
  } else if (command === "download") {
    const cost = await download(values.out, Number(values["max-cost"]));
    console.log(
      JSON.stringify({ path: values.out, estimatedCostUsd: cost }, null, 2),
    );
  } else {
    throw new Error("Use cost or download");
  }
}
