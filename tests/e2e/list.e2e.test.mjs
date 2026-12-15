// The shopping list with real clicks and keys: adding with the remembered or pantry aisle, ticking
// (ticked items collect under "In your basket"), the item sheet with its delete confirmation, moving the
// ticked items to the pantry, the old Plan/Shop key being tidied away, and the error shown when storage is full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startStaticServer } from "./static-server.mjs";

const STOCK = [
  { name: "Eggs", quantity: 2, unit: "pcs", category: "Dairy", restockQuantity: 10 },
  { name: "Apples", quantity: 3, unit: "pcs", category: "Produce", restockQuantity: 6 }
];

test(
  "shopping list: add, tick, edit, delete and move to the pantry",
  { timeout: 90000 },
  async () => {
    const server = await startStaticServer();
    const browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      dialog.accept();
    });
    await page.route("**/data/nevo.json", (route) => route.fulfill({ json: {} }));

    const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), key);
    // Each section of the list as "HEADING: row | row", rows as their visible text.
    const sections = () =>
      page.$$eval("#shoppingSections .aisle-heading", (headings) =>
        headings.map((heading) => {
          const rows = [...heading.nextElementSibling.querySelectorAll(".list-row-main")].map(
            (row) => row.innerText.replace(/\s+/g, " ").trim()
          );
          return `${heading.firstChild.textContent}: ${rows.join(" | ")}`;
        })
      );
    const rowButton = (name) => `#shoppingSections .list-row-main:has-text("${name}")`;
    const tickBox = (name) =>
      `#shoppingSections .list-row:has-text("${name}") input[type="checkbox"]`;

    try {
      await page.goto(`${server.url}/index.html`);
      await page.evaluate((stock) => {
        localStorage.setItem("grocery_scanner_stock_v1", JSON.stringify(stock));
        localStorage.setItem("grocery_scanner_list_mode_v1", "shop");
      }, STOCK);
      await page.reload();
      await page.evaluate(() =>
        document.querySelectorAll("dialog[open]").forEach((d) => d.close())
      );

      // The old Plan/Shop mode key is removed at start-up.
      assert.equal(
        await page.evaluate(() => localStorage.getItem("grocery_scanner_list_mode_v1")),
        null
      );

      await page.click('[data-tab="list"]');
      assert.equal(await page.textContent("#pageSubtitle"), "Nothing to buy");
      assert.match(await page.textContent("#shoppingSections"), /Your list is empty/);
      // No suggestions, no clear button and no move bar on an empty list.
      assert.equal(await page.isVisible("#clearButton"), false);
      assert.equal(await page.isVisible("#listMoveBar"), false);

      // Add is off until something is typed. What is typed becomes the name as it is.
      assert.equal(await page.isDisabled("#listAddButton"), true);
      await page.fill("#listAddInput", "2 l milk");
      assert.equal(await page.isDisabled("#listAddButton"), false);
      await page.press("#listAddInput", "Enter");
      // "apples" is in the pantry under Produce, so it goes there.
      await page.fill("#listAddInput", "apples");
      await page.click("#listAddButton");
      assert.equal(await page.textContent("#toast"), "✓ apples added to Produce");
      assert.equal(await page.evaluate(() => document.activeElement.id), "listAddInput");
      await page.fill("#listAddInput", "Eggs");
      await page.press("#listAddInput", "Enter");
      assert.deepEqual(await sections(), [
        "No aisle: Edit 2 l milk",
        "Produce: Edit apples",
        "Dairy: Edit Eggs"
      ]);
      assert.equal(await page.textContent("#pageSubtitle"), "3 to buy");
      assert.equal(await page.isVisible("#clearButton"), true);

      // The sheet: amount, unit and aisle as plain fields; Save keeps the item where it is.
      await page.click(rowButton("2 l milk"));
      await page.waitForSelector("#listItemDialog[open]");
      await page.fill("#listItemName", "Milk");
      await page.fill("#listItemQuantity", "2");
      await page.selectOption("#listItemUnit", "l");
      await page.selectOption("#listItemAisle", "Dairy");
      await page.click("#listItemSaveButton");
      assert.equal(await page.isVisible("#listItemDialog"), false);
      const milk = (await stored("grocery_scanner_items_v6")).find((item) => item.name === "Milk");
      assert.deepEqual([milk.quantity, milk.unit, milk.category], [2, "l", "Dairy"]);
      assert.match(await page.evaluate(() => document.activeElement.textContent), /Milk/);
      // The aisle is remembered on this device, so "milk" typed again goes to Dairy.
      assert.deepEqual(
        await page.evaluate(() =>
          JSON.parse(localStorage.getItem("grocery_scanner_aisle_memory_v1"))
        ),
        { milk: "Dairy" }
      );

      // Escape closes the sheet without saving and puts focus back on the row.
      await page.click(rowButton("Eggs"));
      await page.fill("#listItemName", "Changed");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("listItemDialog").open);
      assert.match(await page.evaluate(() => document.activeElement.textContent), /Eggs/);

      // Delete asks first, with focus on "Keep it"; keeping changes nothing.
      await page.click(rowButton("apples"));
      await page.click("#listItemDeleteButton");
      assert.equal(await page.isVisible("#listItemDeleteConfirm"), true);
      assert.equal(await page.isVisible("#listItemSaveButton"), false);
      assert.equal(
        await page.textContent("#listItemDeleteText"),
        "Delete apples? It can't be brought back."
      );
      assert.equal(await page.evaluate(() => document.activeElement.id), "listItemKeepButton");
      await page.keyboard.press("Enter");
      assert.equal(await page.isVisible("#listItemDeleteConfirm"), false);
      assert.equal(await page.evaluate(() => document.activeElement.id), "listItemDeleteButton");
      assert.equal((await stored("grocery_scanner_items_v6")).length, 3);
      // Asking again and confirming deletes it, with no Undo.
      await page.click("#listItemDeleteButton");
      await page.click("#listItemConfirmDeleteButton");
      assert.equal(await page.isVisible("#listItemDialog"), false);
      assert.equal(await page.textContent("#toast"), "apples deleted");
      assert.equal(await page.$("#toast .toast-action"), null);
      assert.deepEqual(
        (await stored("grocery_scanner_items_v6")).map((item) => item.name),
        ["Milk", "Eggs"]
      );
      // A sheet opened again starts with its normal buttons, not the question.
      await page.click(rowButton("Eggs"));
      assert.equal(await page.isVisible("#listItemDeleteConfirm"), false);
      assert.equal(await page.isVisible("#listItemSaveButton"), true);
      await page.fill("#listItemQuantity", "8");
      await page.selectOption("#listItemUnit", "pcs");
      await page.click("#listItemSaveButton");

      // Ticking moves an item under "In your basket" and shows the move button.
      await page.fill("#listAddInput", "Bread");
      await page.press("#listAddInput", "Enter");
      await page.click(tickBox("Milk"));
      assert.equal(await page.evaluate(() => document.activeElement.type), "checkbox");
      await page.click(tickBox("Eggs"));
      assert.deepEqual(await sections(), [
        "No aisle: Edit Bread",
        "In your basket: Edit Milk 2 l | Edit Eggs 8 pcs"
      ]);
      assert.equal(await page.textContent("#pageSubtitle"), "1 to buy");
      assert.equal(await page.textContent("#listMoveButton"), "Move 2 ticked to pantry");
      // Unticking puts it back in its aisle.
      await page.click(tickBox("Milk"));
      assert.equal(await page.textContent("#listMoveButton"), "Move 1 ticked to pantry");
      await page.click(tickBox("Milk"));

      // The confirmation shows what each item does to the pantry and what stays behind.
      await page.click("#listMoveButton");
      await page.waitForSelector("#moveDialog[open]");
      assert.deepEqual(
        await page.$$eval("#moveList li", (items) => items.map((li) => li.textContent)),
        ["MilkNew · 2 l", "Eggs2 → 10 pcs"]
      );
      assert.equal(
        await page.textContent("#moveStayNote"),
        "1 item you didn't tick stays on your list."
      );
      await page.click("#moveConfirmButton");

      const stock = await stored("grocery_scanner_stock_v1");
      const eggs = stock.find((item) => item.name === "Eggs");
      assert.deepEqual([eggs.quantity, eggs.restockQuantity], [10, 10]);
      const newMilk = stock.find((item) => item.name === "Milk");
      assert.deepEqual([newMilk.quantity, newMilk.unit, newMilk.restockQuantity], [2, "l", 2]);
      assert.deepEqual(
        (await stored("grocery_scanner_items_v6")).map((item) => item.name),
        ["Bread"]
      );
      assert.equal(await page.isVisible("#listMoveBar"), false);
      assert.equal(await page.evaluate(() => document.activeElement.id), "listAddInput");

      // Storage full: the move is undone on both lists and the error explains it.
      await page.click(tickBox("Bread"));
      await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        window.__realSetItem = original;
        Storage.prototype.setItem = function (key, value) {
          if (key === "grocery_scanner_stock_v1") {
            throw new DOMException("full", "QuotaExceededError");
          }
          return original.call(this, key, value);
        };
      });
      await page.click("#listMoveButton");
      await page.click("#moveConfirmButton");
      assert.equal(await page.isVisible("#listSaveError"), true);
      assert.deepEqual(
        (await stored("grocery_scanner_items_v6")).map((item) => item.name),
        ["Bread"]
      );
      assert.equal(
        (await stored("grocery_scanner_stock_v1")).some((item) => item.name === "Bread"),
        false
      );
      assert.equal(await page.textContent("#listMoveButton"), "Move 1 ticked to pantry");

      // Clear list asks first.
      await page.evaluate(() => {
        Storage.prototype.setItem = window.__realSetItem;
      });
      await page.click("#clearButton");
      assert.match(
        dialogs.at(-1),
        /Delete all 1 item from your shopping list\? This can't be undone\./
      );
      assert.match(await page.textContent("#shoppingSections"), /Your list is empty/);

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await server.close();
    }
  }
);
