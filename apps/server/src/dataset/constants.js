export const ARCHIVE_SHA256 =
  "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f";

export const ARCHIVE_FILES = [
  "twiggy_genie_v1/README.md",
  "twiggy_genie_v1/restaurants.json",
  "twiggy_genie_v1/restaurants.csv",
  "twiggy_genie_v1/dishes.json",
  "twiggy_genie_v1/dishes.csv",
  "twiggy_genie_v1/intents.json",
];

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"];

export const CLOSED_RESTAURANT_IDS = [
  "R013",
  "R026",
  "R039",
  "R052",
  "R065",
  "R078",
  "R091",
  "R104",
  "R117",
];

export const INSTRUCTION_RESTAURANT_IDS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
];

export function catalogSentence(restaurant) {
  return `${restaurant.cuisine} favourites in ${restaurant.city}, cooked fresh.`;
}
