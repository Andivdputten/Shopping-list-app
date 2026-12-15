// Unit tests for the aisle a typed item goes into on the shopping list (js/aisle-memory.js).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AISLE_MEMORY_STORAGE_KEY } from "../../js/constants.js";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
};
const { rememberAisle, suggestAisle } = await import("../../js/aisle-memory.js");

beforeEach(() => store.clear());

test("the aisle comes from what you chose before, then from the pantry", () => {
  const pantry = [
    { name: "Eggs", category: "Dairy" },
    { name: "Rice", category: "" }
  ];
  assert.deepEqual(suggestAisle("egg", pantry), { category: "Dairy", source: "pantry" });
  assert.equal(suggestAisle("rice", pantry), null);
  assert.equal(suggestAisle("", pantry), null);

  rememberAisle("Eggs", "Produce");
  assert.deepEqual(suggestAisle("eggs", pantry), { category: "Produce", source: "history" });
  // Unknown aisles and "No aisle" aren't remembered.
  rememberAisle("Rice", "");
  rememberAisle("Rice", "Snacks");
  assert.equal(suggestAisle("rice", pantry), null);
  assert.deepEqual(Object.keys(JSON.parse(store.get(AISLE_MEMORY_STORAGE_KEY))), ["egg"]);
});
