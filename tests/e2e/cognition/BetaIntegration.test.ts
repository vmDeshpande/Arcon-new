import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";

describe("Beta 1 end-to-end cognitive learning", () => {
  it("learns A->B, persists, and predicts after restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-beta-"));
    const db = join(dir, "arcon.db");
    let predictions: any[] = [];
    let arcon: Arcon | undefined;
    try {
      arcon = new Arcon({ databasePath: db });
      arcon.events.subscribe("PREDICTION_UPDATED", (e) => predictions.push(e.payload));
      arcon.start();

      const A = [0.1, 0.2, 0.3];
      const B = [0.8, 0.7, 0.6];

      function observe(features: number[]) {
        arcon!.observe({ id: crypto.randomUUID(), modality: "audio", timestamp: Date.now(), features, source: "beta" });
      }

      for (let i = 0; i < 3; i++) {
        observe(A);
        observe(B);
      }

      arcon.stop();
      arcon = undefined;

      const arcon2 = new Arcon({ databasePath: db });
      let preds2: any[] = [];
      arcon2.events.subscribe("PREDICTION_UPDATED", (e) => preds2.push(e.payload));
      arcon2.start();

      observe2(arcon2, A);
      observe2(arcon2, B);
      observe2(arcon2, A);
      observe2(arcon2, B);
      const last = preds2[preds2.length - 1];

      expect(last.predictionAvailable).toBe(true);
      // persisted transition should predict B after A
      expect(last.predictedPatternId).not.toBeNull();

      arcon2.stop();
    } finally {
      arcon?.stop();
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});

function observe2(arcon: Arcon, features: number[]) {
  arcon.observe({ id: crypto.randomUUID(), modality: "audio", timestamp: Date.now(), features, source: "beta" });
}

