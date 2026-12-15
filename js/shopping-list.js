// The shopping list: one list grouped by aisle, with a tick box on every row. Ticked items collect
// under "In your basket" at the bottom, and one button moves them all to the pantry after a confirmation.
// Tapping an item opens the edit sheet (js/list-item-sheet.js), which is also the only place to delete.
// Items are found by their id, never by their position, so a redraw can't make a change hit the wrong item.
import { rememberAisle, suggestAisle } from "./aisle-memory.js";
import { CATEGORY_ORDER, OLD_LIST_MODE_STORAGE_KEY, STOCK_STORAGE_KEY } from "./constants.js";
import {
  clearButton,
  listEls,
  listMacroChart,
  listMacroCoverage,
  listMacroLegend,
  shoppingSections
} from "./dom.js";
import { buildMetaText } from "./format.js";
import { resetForm } from "./item-form.js";
import {
  createShoppingItem,
  createStockItem,
  markRestocked,
  mergeStockItems,
  normalizeCategory,
  touchItem
} from "./items.js";
import { initItemSheet, openItemSheet } from "./list-item-sheet.js";
import { findMatchingStockIndex, renderStockList } from "./pantry.js";
import { saveItems, saveListAndStock, setSaveFailureHandler } from "./persistence.js";
import { renderRecipeBuilder, renderRecipeItemOptions } from "./recipe-builder.js";
import { renderSavedRecipes } from "./saved-recipes.js";
import { state } from "./state.js";
import { renderMacroStatBlock } from "./statistics.js";
import { refreshSubtitle, setSubtitleProvider, updateTabBadges } from "./tabs.js";
import { setStatus, showToast } from "./ui.js";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function indexOfId(id) {
  return state.items.findIndex((item) => item.id === id);
}

function toBuyCount() {
  return state.items.filter((item) => !item.bought).length;
}

// After a redraw the old buttons are gone; this puts the keyboard focus back on the new one.
function focusAfterRender(selector, fallback) {
  const target = shoppingSections.querySelector(selector) || fallback;
  if (target && typeof target.focus === "function") {
    target.focus();
  }
}

function rowSelector(id) {
  return `[data-id="${CSS.escape(id)}"]`;
}

// The header subtitle while the List tab is open.
export function listSubtitle() {
  if (state.items.length === 0) {
    return "Nothing to buy";
  }
  const toBuy = toBuyCount();
  return toBuy === 0 ? "Everything's in your basket" : `${toBuy} to buy`;
}

// ---------------------------------------------------------------------------
// Start-up wiring
// ---------------------------------------------------------------------------

export function initShoppingList() {
  try {
    localStorage.removeItem(OLD_LIST_MODE_STORAGE_KEY);
  } catch (error) {
    // A leftover key is harmless; it is only tidied away.
  }
  setSubtitleProvider("list", listSubtitle);
  initItemSheet();

  listEls.listAddInput.addEventListener("input", () => {
    listEls.listAddButton.disabled = listEls.listAddInput.value.trim() === "";
  });
  listEls.listAddInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      addFromInput();
    }
  });
  listEls.listAddButton.addEventListener("click", addFromInput);

  listEls.listMoveButton.addEventListener("click", openMoveDialog);
  listEls.moveCancelButton.addEventListener("click", () => listEls.moveDialog.close());
  listEls.moveConfirmButton.addEventListener("click", moveBoughtToPantry);
  listEls.moveDialog.addEventListener("close", () => {
    if (listEls.moveDialog.open) {
      return;
    }
    const back = listEls.listMoveBar.classList.contains("hidden")
      ? listEls.listAddInput
      : listEls.listMoveButton;
    back.focus();
  });

  clearButton.addEventListener("click", () => {
    clearAllItems();
    listEls.listAddInput.focus();
  });

  setSaveFailureHandler(showSaveError);
  listEls.listSaveRetryButton.addEventListener("click", () => {
    if (saveListAndStock()) {
      listEls.listSaveError.classList.add("hidden");
      setStatus("Your list and pantry are saved.");
      showToast("Saved");
    }
  });
}

function showSaveError(key) {
  const what = key === STOCK_STORAGE_KEY ? "your last pantry change" : "your last change";
  listEls.listSaveErrorText.textContent =
    `This device's storage for the app is full, so ${what} will be gone after a reload. ` +
    "Export a backup and remove old recipes in Settings to make room, then try again.";
  listEls.listSaveError.classList.remove("hidden");
  setStatus("Couldn't save: the browser storage is full.");
}

// ---------------------------------------------------------------------------
// Lookups used by the Scanner form
// ---------------------------------------------------------------------------

export function findItemIndexByBarcode(barcode) {
  if (typeof barcode !== "string" || barcode.trim() === "") {
    return null;
  }

  const normalizedBarcode = barcode.trim();

  const index = state.items.findIndex((item) => {
    return typeof item.barcode === "string" && item.barcode.trim() === normalizedBarcode;
  });

  return index === -1 ? null : index;
}

export function findDuplicateBarcodeIndex(barcode, ignoreIndex) {
  const matchIndex = findItemIndexByBarcode(barcode);

  if (matchIndex === null) {
    return null;
  }

  if (ignoreIndex !== null && matchIndex === ignoreIndex) {
    return null;
  }

  return matchIndex;
}

// ---------------------------------------------------------------------------
// Adding
// ---------------------------------------------------------------------------

// Adds what is typed as one new item. It goes into the aisle the same name was put in before, or
// the aisle of the same item in the pantry (js/aisle-memory.js); the amount is set in the edit sheet.
function addFromInput() {
  const name = listEls.listAddInput.value.trim().replace(/\s+/g, " ");
  if (name === "") {
    return;
  }
  const aisle = suggestAisle(name, state.stockItems);
  const item = createShoppingItem({ name, category: aisle ? aisle.category : "" });
  state.items.push(item);

  listEls.listAddInput.value = "";
  listEls.listAddButton.disabled = true;
  saveItems();
  renderList();
  const where = aisle ? aisle.category : "your list";
  setStatus(`Added "${name}" to ${where}.`);
  showToast(`${name} added to ${where}`);
  // A short highlight shows where the new row landed; the field stays ready for the next item.
  const row = shoppingSections.querySelector(rowSelector(item.id));
  if (row) {
    row.classList.add("just-added");
  }
  listEls.listAddInput.focus();
}

// ---------------------------------------------------------------------------
// Changing and removing items
// ---------------------------------------------------------------------------

function toggleBought(id) {
  const index = indexOfId(id);
  if (index === -1) {
    return;
  }
  const item = state.items[index];
  item.bought = !item.bought;
  touchItem(item);
  saveItems();
  renderList();
  setStatus(`Marked "${item.name}" as ${item.bought ? "bought" : "not bought"}.`);
  focusAfterRender(`${rowSelector(id)} input[type="checkbox"]`);
}

function openSheetFor(id, opener) {
  const index = indexOfId(id);
  if (index === -1) {
    return;
  }
  openItemSheet(state.items[index], {
    opener,
    onSave: (fields) => saveFromSheet(id, fields),
    onDelete: () => deleteItemById(id)
  });
}

function saveFromSheet(id, fields) {
  const index = indexOfId(id);
  if (index === -1) {
    return;
  }
  const existing = state.items[index];
  // createShoppingItem() keeps the id, barcode and other fields and resets "bought"; put that back.
  const updated = createShoppingItem({ ...existing, ...fields });
  updated.bought = existing.bought;
  state.items[index] = touchItem(updated);
  rememberAisle(updated.name, updated.category);
  saveItems();
  renderList();
  setStatus(`Updated "${updated.name}".`);
  showToast(`${updated.name} updated`);
  focusAfterRender(`${rowSelector(id)} .list-row-main`, listEls.listAddInput);
}

function deleteItemById(id) {
  const index = indexOfId(id);
  if (index === -1) {
    return;
  }
  const [removed] = state.items.splice(index, 1);
  if (state.editId === removed.id) {
    resetForm();
  }
  saveItems();
  renderList();
  setStatus(`Deleted "${removed.name}".`);
  showToast(`${removed.name} deleted`, undefined, { icon: false });
  listEls.listAddInput.focus();
}

export function clearAllItems() {
  if (state.items.length === 0) {
    setStatus("There is nothing to clear.");
    return;
  }

  // Ask before wiping the whole list, because there is no undo and no backup.
  if (
    !window.confirm(
      `Delete all ${state.items.length} item${state.items.length === 1 ? "" : "s"} from your shopping list? This can't be undone.`
    )
  ) {
    setStatus("Clear cancelled.");
    return;
  }

  state.items = [];
  resetForm();
  saveItems();
  renderList();
  setStatus("All items cleared.");
}

// ---------------------------------------------------------------------------
// Moving ticked items to the pantry
// ---------------------------------------------------------------------------

// What moving one item does to the pantry, for the confirmation: [plain text, highlighted text].
function describeMove(item) {
  const index = findMatchingStockIndex(item);
  const amount = buildMetaText(item);
  if (index === null) {
    return ["", amount ? `New · ${amount}` : "New"];
  }
  const stockItem = state.stockItems[index];
  const merged = mergeStockItems(stockItem, item);
  if (typeof merged.quantity === "number" && merged.quantity !== stockItem.quantity) {
    const before = typeof stockItem.quantity === "number" ? stockItem.quantity : 0;
    return [`${before} → `, buildMetaText(merged)];
  }
  return ["Already in pantry", ""];
}

function openMoveDialog() {
  const bought = state.items.filter((item) => item.bought);
  if (bought.length === 0) {
    return;
  }

  listEls.moveDialogTitle.textContent = `Move ${plural(bought.length, "item")} to your pantry?`;
  listEls.moveList.innerHTML = "";
  bought.forEach((item) => {
    const li = el("li");
    li.appendChild(el("span", "move-name", item.name));
    const [plain, strong] = describeMove(item);
    const tag = el("span", "move-tag", plain);
    if (strong) {
      tag.appendChild(el("b", "", strong));
    }
    li.appendChild(tag);
    listEls.moveList.appendChild(li);
  });

  const staying = state.items.length - bought.length;
  listEls.moveStayNote.textContent =
    staying === 0
      ? ""
      : `${plural(staying, "item")} you didn't tick ${staying === 1 ? "stays" : "stay"} on your list.`;
  listEls.moveStayNote.classList.toggle("hidden", staying === 0);
  listEls.moveConfirmButton.textContent = `Move ${bought.length} to pantry`;
  listEls.moveDialog.showModal();
  listEls.moveConfirmButton.focus();
}

// Moves every ticked item into the pantry (adding to matching stock) in one save of both lists.
// If the save fails, both lists go back to how they were and the error banner explains why.
function moveBoughtToPantry() {
  const itemsBefore = state.items;
  const stockBefore = state.stockItems;
  const moving = itemsBefore.filter((item) => item.bought);
  if (moving.length === 0) {
    listEls.moveDialog.close();
    return;
  }

  state.stockItems = [...stockBefore];
  moving.forEach((item) => {
    const index = findMatchingStockIndex(item);
    if (index === null) {
      const idTaken = state.stockItems.some((stockItem) => stockItem.id === item.id);
      const added = createStockItem({ ...item, id: idTaken ? undefined : item.id });
      state.stockItems.push(touchItem(markRestocked(added, null)));
    } else {
      const quantityBefore = state.stockItems[index].quantity;
      state.stockItems[index] = touchItem(
        markRestocked(mergeStockItems(state.stockItems[index], item), quantityBefore)
      );
    }
  });
  state.items = itemsBefore.filter((item) => !item.bought);

  if (!saveListAndStock()) {
    state.items = itemsBefore;
    state.stockItems = stockBefore;
    listEls.moveDialog.close();
    renderList();
    renderStockList();
    return;
  }

  if (moving.some((item) => item.id === state.editId)) {
    resetForm();
  }
  listEls.moveDialog.close();
  renderList();
  renderStockList();
  setStatus(`Moved ${plural(moving.length, "item")} to your pantry.`);
  showToast(`${plural(moving.length, "item")} moved to your pantry`);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export function renderList() {
  updateTabBadges();
  renderMacroStatBlock(state.items, listMacroChart, listMacroLegend, listMacroCoverage);
  renderRecipeItemOptions();
  renderRecipeBuilder();
  renderSavedRecipes();
  refreshSubtitle("list");

  shoppingSections.innerHTML = "";
  if (state.items.length === 0) {
    renderEmpty();
  } else {
    renderItems();
  }
  renderMoveBar();
}

function renderMoveBar() {
  const bought = state.items.length - toBuyCount();
  listEls.listMoveButton.textContent = bought > 0 ? `Move ${bought} ticked to pantry` : "";
  listEls.listMoveBar.classList.toggle("hidden", bought === 0);
}

// Items grouped by aisle, in the store order of CATEGORY_ORDER; items without an aisle come first.
function groupByAisle(items) {
  const groups = new Map(CATEGORY_ORDER.map((category) => [category, []]));
  items.forEach((item) => groups.get(normalizeCategory(item.category)).push(item));
  return [...groups.entries()]
    .filter(([, groupItems]) => groupItems.length > 0)
    .map(([category, groupItems]) => ({
      label: category === "" ? "No aisle" : category,
      items: groupItems
    }));
}

function renderGroup(card, label, items, headingClass = "") {
  const heading = el("h3", `aisle-heading ${headingClass}`.trim());
  heading.appendChild(el("span", "", label));
  heading.appendChild(el("span", "aisle-count", String(items.length)));
  card.appendChild(heading);
  const list = el("ul", "list-rows");
  items.forEach((item) => list.appendChild(createRow(item)));
  card.appendChild(list);
}

// Still to buy, by aisle; then everything ticked under "In your basket", also in aisle order.
function renderItems() {
  const card = el("section", "card list-card");
  card.setAttribute("aria-label", "Your shopping list");
  groupByAisle(state.items.filter((item) => !item.bought)).forEach((group) =>
    renderGroup(card, group.label, group.items)
  );
  const bought = groupByAisle(state.items.filter((item) => item.bought)).flatMap(
    (group) => group.items
  );
  if (bought.length > 0) {
    renderGroup(card, "In your basket", bought, "basket-heading");
  }
  listEls.listFoot.classList.remove("hidden");
  card.appendChild(listEls.listFoot);
  shoppingSections.appendChild(card);
}

function createRow(item) {
  const li = el("li", item.bought ? "list-row bought" : "list-row");
  li.dataset.id = item.id;
  const amount = buildMetaText(item);

  const tick = el("label", "list-tick");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = item.bought;
  box.setAttribute("aria-label", amount ? `${item.name}, ${amount}` : item.name);
  box.addEventListener("change", () => toggleBought(item.id));
  tick.appendChild(box);
  li.appendChild(tick);

  const main = el("button", "list-row-main");
  main.type = "button";
  const text = el("span", "list-row-text");
  text.appendChild(el("span", "sr-only", "Edit "));
  text.appendChild(el("span", "list-row-name", item.name));
  if (item.note) {
    text.appendChild(el("span", "list-row-note", item.note));
  }
  main.appendChild(text);
  if (amount) {
    main.appendChild(el("span", "list-row-amount", amount));
  }
  main.addEventListener("click", () => openSheetFor(item.id, main));
  li.appendChild(main);
  return li;
}

function renderEmpty() {
  listEls.listFoot.classList.add("hidden");
  const card = el("section", "card list-empty");
  card.appendChild(el("h3", "", "Your list is empty"));
  card.appendChild(el("p", "", "Type what you need above, or scan a product on the Scanner tab."));
  shoppingSections.appendChild(card);
}
