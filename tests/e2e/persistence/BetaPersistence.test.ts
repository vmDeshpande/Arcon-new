import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";

function obs(arcon: Arcon, features: number[]) {
  arcon.observe({ id: crypto.randomUUID(), modality: "audio", timestamp: Date.now(), features, source: "beta2" });
}

describe("Beta 2 persistence and restart stability", () => {
  it("survives multiple restart cycles", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-beta2-"));
    const db = join(dir, "arcon.db");
    const A = [0.1, 0.2, 0.3];
    const B = [0.8, 0.7, 0.6];

    for (let cycle = 0; cycle < 2; cycle++) {
      const arcon = new Arcon({ databasePath: db });
      arcon.start();
      obs(arcon, A);
      obs(arcon, B);
      obs(arcon, A);
      obs(arcon, B);
      arcon.stop();
    }

    const arcon = new Arcon({ databasePath: db });
    const preds: any[] = [];
    arcon.events.subscribe("PREDICTION_UPDATED", (e) => preds.push(e.payload));
    arcon.start();
    obs(arcon, A);
    obs(arcon, B);
    obs(arcon, A);
    obs(arcon, B);
    const last = preds[preds.length - 1];
    expect(last.predictionAvailable).toBe(true);
    arcon.stop();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  });

  it("persists multiple transitions", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-beta2b-"));
    const db = join(dir, "arcon.db");
    const pairs = [[[0.1,0.2,0.3],[0.9,0.8,0.7]], [[0.2,0.9,0.1],[0.7,0.1,0.8]], [[0.5,0.1,0.9],[0.1,0.9,0.2]]];
    const arcon = new Arcon({ databasePath: db });
    arcon.start();
    for (const [a,b] of pairs) {
      for (let i=0;i<3;i++){ obs(arcon,a); obs(arcon,b); }
    }
    arcon.stop();

    const arcon2 = new Arcon({ databasePath: db });
    arcon2.start();
    expect(arcon2.attention.getPatternCount()).toBeGreaterThanOrEqual(4);
    arcon2.stop();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  });
});

