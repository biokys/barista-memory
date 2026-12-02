import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./db/db.js";
import { createCoffee, listCoffees, coffeeSummary } from "./coffees.js";
import { recordSetup, updateSetup } from "./setups.js";

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "bm-setups-"));
  const db = openDatabase(join(dir, "archive.db"));
  return { db, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("switching back to a coffee restores its own grind, dose and roast date", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii" });
  const b = createCoffee(db, { name: "Brazil Cerrado" });

  recordSetup(db, { coffee_id: a.id, grind_setting: "8", dose_g: 17, roast_date: "2026-11-10", basket: "18 g", valid_from: now - 300 });
  recordSetup(db, { coffee_id: b.id, valid_from: now - 200 });
  recordSetup(db, { grind_setting: "14", dose_g: 18.5, roast_date: "2026-11-20", valid_from: now - 150 });
  const back = recordSetup(db, { coffee_id: a.id, valid_from: now - 100 });

  assert.equal(back.grind_setting, "8");
  assert.equal(back.dose_g, 17);
  assert.equal(back.roast_date, "2026-11-10");
  assert.equal(back.basket, "18 g", "the basket is equipment and stays as it is");

  // And to B again: where B was left, not its first period.
  const again = recordSetup(db, { coffee_id: b.id, valid_from: now - 50 });
  assert.equal(again.grind_setting, "14");
  assert.equal(again.dose_g, 18.5);
  done();
});

test("a coffee never used before inherits the grinder as it stands", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii" });
  const b = createCoffee(db, { name: "Brazil Cerrado" });
  recordSetup(db, { coffee_id: a.id, grind_setting: "8", dose_g: 17, valid_from: now - 200 });
  const first = recordSetup(db, { coffee_id: b.id, valid_from: now - 100 });
  assert.equal(first.grind_setting, "8");
  assert.equal(first.dose_g, 17);
  done();
});

test("a field named in the switch wins over the remembered one, by bean text too", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii", roaster: "Doubleshot" });
  const b = createCoffee(db, { name: "Brazil Cerrado" });
  recordSetup(db, { coffee_id: a.id, grind_setting: "8", dose_g: 17, valid_from: now - 300 });
  recordSetup(db, { coffee_id: b.id, grind_setting: "14", valid_from: now - 200 });

  const named = recordSetup(db, { bean: "Kenya Kii", roaster: "Doubleshot", grind_setting: "9", valid_from: now - 100 });
  assert.equal(named.coffee_id, a.id);
  assert.equal(named.grind_setting, "9");
  assert.equal(named.dose_g, 17);
  done();
});

test("a corrected old period is what the next switch restores", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii" });
  const b = createCoffee(db, { name: "Brazil Cerrado" });
  const wrong = recordSetup(db, { coffee_id: a.id, grind_setting: "80", valid_from: now - 300 });
  recordSetup(db, { coffee_id: b.id, grind_setting: "14", valid_from: now - 200 });
  updateSetup(db, wrong.id, { grind_setting: "8" });
  assert.equal(recordSetup(db, { coffee_id: a.id, valid_from: now - 100 }).grind_setting, "8");
  done();
});

test("adjusting the grind without switching coffee changes nothing else", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii" });
  recordSetup(db, { coffee_id: a.id, grind_setting: "8", dose_g: 17, valid_from: now - 200 });
  const nudged = recordSetup(db, { grind_setting: "7.5", valid_from: now - 100 });
  assert.equal(nudged.grind_setting, "7.5");
  assert.equal(nudged.dose_g, 17);
  // Pressing "use" on the coffee already in use opens no period.
  assert.equal(recordSetup(db, { coffee_id: a.id }).id, nudged.id);
  done();
});

test("the coffee list shows where each coffee was left, the grind a switch restores", () => {
  const { db, done } = scratch();
  const now = Math.floor(Date.now() / 1000);
  const a = createCoffee(db, { name: "Kenya Kii" });
  const b = createCoffee(db, { name: "Brazil Cerrado" });
  const fresh = createCoffee(db, { name: "Kolumbie Dulce" });
  recordSetup(db, { coffee_id: a.id, grind_setting: "8", dose_g: 17, valid_from: now - 300 });
  recordSetup(db, { grind_setting: "7.5", valid_from: now - 250 });
  recordSetup(db, { coffee_id: b.id, grind_setting: "14", dose_g: 18.5, valid_from: now - 200 });
  // A period recorded ahead of time is not where the coffee was left yet.
  recordSetup(db, { coffee_id: a.id, grind_setting: "99", valid_from: now + 3600 });

  const byId = new Map(listCoffees(db).map((c) => [c.id, c]));
  assert.equal(byId.get(a.id)!.last_grind, "7.5");
  assert.equal(byId.get(a.id)!.last_dose_g, 17);
  assert.equal(byId.get(b.id)!.last_grind, "14");
  assert.equal(byId.get(fresh.id)!.last_grind, null);
  assert.equal(coffeeSummary(db, a.id)!.last_grind, "7.5");
  done();
});
