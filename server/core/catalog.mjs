// Temporary minimal catalog shim for Stage 1; replaced with full 50-dish catalog in Stage 2.
export function getAllDishes() {
  return [];
}
export function getDishBySlug() {
  return null;
}
export function searchDishes() {
  return [];
}
export function matchDish() {
  return null;
}
export function findSimilarDishes() {
  return [];
}
export function enrichAnalysisWithCatalog(normalized) {
  return normalized;
}
