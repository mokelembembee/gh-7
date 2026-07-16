// Machine-readable ingredient IDs: "Blue cheese" -> BLUE_CHEESE.
//
// IDs are SCREAMING_SNAKE_CASE ASCII, derived from the canonical Indonesian
// name. They double as stable database keys and as tokens an LLM can emit
// verbatim, so they must stay diacritic- and punctuation-free.

export function toIngredientId(name: string): string {
  const id = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // é -> e, so "Purée" -> PUREE
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!id) throw new Error(`Name produced an empty id: ${JSON.stringify(name)}`);
  return id;
}

export function isValidIngredientId(id: string): boolean {
  return /^[A-Z0-9]+(?:_[A-Z0-9]+)*$/.test(id);
}
