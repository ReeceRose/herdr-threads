// A model's id as a short name: "claude-opus-5-6" is "Opus 5.6". Others stay
// as their agent writes them. Plain functions: tests/test_model.mjs.

export function modelName(id) {
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id ?? "");
  if (!m) return id ?? "";
  const [, family, major, minor] = m;
  return `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}
