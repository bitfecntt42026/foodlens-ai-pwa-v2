// Temporary minimal embeddings shim for Stage 1; replaced with full gemini-embedding-2 module in Stage 3.
export class SemanticCache {
  getByHash() { return null; }
  setByHash() {}
  get() { return null; }
  set() {}
}
export function getVectorIndexStatus() {
  return { ready: false, count: 0, model: 'gemini-embedding-2', dimensions: 768 };
}
export async function embedImage() {
  return null;
}
export function searchSimilarByVector() {
  return [];
}
