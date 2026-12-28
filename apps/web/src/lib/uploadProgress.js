export function uploadPercentage({ loaded, total } = {}) {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0 || loaded < 0) return null;
  return Math.min(100, Math.round((loaded / total) * 100));
}
