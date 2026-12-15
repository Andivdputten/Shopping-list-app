// The sheet for editing one shopping-list item: name, amount, aisle and note, with barcode, nutrition
// and pack weight behind "More details". Delete asks first, inside the sheet, because it can't be undone.
// It only reads and checks the form; js/shopping-list.js decides what saving and deleting do.
import { CATEGORY_ORDER } from "./constants.js";
import { listEls } from "./dom.js";
import { formatNutritionInputValue, parseOptionalNumberInput } from "./format.js";
import { normalizeCategory } from "./items.js";
import { normalizeNutrition } from "./nutrition.js";

// { name, onSave, onDelete, opener } for the item being edited, or null when the sheet is closed.
let current = null;

export function initItemSheet() {
  CATEGORY_ORDER.forEach((category) => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category === "" ? "No aisle" : category;
    listEls.listItemAisle.appendChild(option);
  });

  listEls.listItemForm.addEventListener("submit", (event) => {
    event.preventDefault();
    save();
  });
  listEls.listItemCancelButton.addEventListener("click", () => listEls.listItemDialog.close());
  listEls.listItemDeleteButton.addEventListener("click", () => showDeleteConfirm(true));
  listEls.listItemKeepButton.addEventListener("click", () => {
    showDeleteConfirm(false);
    listEls.listItemDeleteButton.focus();
  });
  listEls.listItemConfirmDeleteButton.addEventListener("click", () => {
    const sheet = finish();
    if (sheet) {
      sheet.onDelete();
    }
  });
  // Escape and Cancel end here: focus goes back to what opened the sheet. The "close" event arrives
  // a moment after close(); if the sheet was opened again meanwhile, it belongs to the earlier one.
  listEls.listItemDialog.addEventListener("close", () => {
    if (listEls.listItemDialog.open || current === null) {
      return;
    }
    const { opener } = current;
    current = null;
    if (opener && opener.isConnected) {
      opener.focus();
    } else {
      listEls.listAddInput.focus();
    }
  });
}

// The question "Delete Milk?" takes the place of the sheet's buttons until it is answered.
function showDeleteConfirm(asking) {
  listEls.listItemActions.classList.toggle("hidden", asking);
  listEls.listItemDeleteConfirm.classList.toggle("hidden", !asking);
  if (asking) {
    const name = current ? current.name : "this item";
    listEls.listItemDeleteText.textContent = `Delete ${name}? It can't be brought back.`;
    listEls.listItemKeepButton.focus();
  }
}

// Closes the sheet for Save and Delete, which redraw the list and place the focus themselves.
function finish() {
  const sheet = current;
  current = null;
  listEls.listItemDialog.close();
  return sheet;
}

export function openItemSheet(item, { onSave, onDelete, opener }) {
  current = { name: item.name, onSave, onDelete, opener };
  const nutrition = normalizeNutrition(item.nutrition);

  listEls.listItemDialogTitle.textContent = `Edit ${item.name}`;
  listEls.listItemName.value = item.name;
  listEls.listItemQuantity.value = typeof item.quantity === "number" ? String(item.quantity) : "";
  listEls.listItemUnit.value = item.unit || "";
  listEls.listItemNote.value = item.note || "";
  listEls.listItemBarcode.value = item.barcode || "";
  listEls.listItemKcal.value = formatNutritionInputValue(nutrition.kcal100g);
  listEls.listItemProtein.value = formatNutritionInputValue(nutrition.protein100g);
  listEls.listItemCarbs.value = formatNutritionInputValue(nutrition.carbs100g);
  listEls.listItemFat.value = formatNutritionInputValue(nutrition.fat100g);
  listEls.listItemFiber.value = formatNutritionInputValue(nutrition.fiber100g);
  listEls.listItemPackGrams.value =
    typeof item.packGrams === "number" ? String(item.packGrams) : "";
  listEls.listItemError.textContent = "";
  listEls.listItemForm.querySelector("details").open = false;

  listEls.listItemAisle.value = normalizeCategory(item.category);
  showDeleteConfirm(false);

  listEls.listItemDialog.showModal();
  listEls.listItemName.focus();
}

function showError(message, field) {
  listEls.listItemError.textContent = message;
  field.focus();
}

function save() {
  const name = listEls.listItemName.value.trim();
  if (name === "") {
    showError("Type a name first.", listEls.listItemName);
    return;
  }

  const quantityText = listEls.listItemQuantity.value.trim();
  let quantity = null;
  if (quantityText !== "") {
    quantity = Number(quantityText);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      showError("The amount must be more than 0, or leave it empty.", listEls.listItemQuantity);
      return;
    }
  }

  const packGrams = parseOptionalNumberInput(listEls.listItemPackGrams.value);

  const fields = {
    name,
    quantity,
    unit: listEls.listItemUnit.value,
    category: listEls.listItemAisle.value,
    note: listEls.listItemNote.value.trim(),
    nutrition: normalizeNutrition({
      kcal100g: parseOptionalNumberInput(listEls.listItemKcal.value),
      protein100g: parseOptionalNumberInput(listEls.listItemProtein.value),
      carbs100g: parseOptionalNumberInput(listEls.listItemCarbs.value),
      fat100g: parseOptionalNumberInput(listEls.listItemFat.value),
      fiber100g: parseOptionalNumberInput(listEls.listItemFiber.value)
    }),
    packGrams: packGrams !== null && packGrams > 0 ? packGrams : null
  };

  const sheet = finish();
  if (sheet) {
    sheet.onSave(fields);
  }
}
