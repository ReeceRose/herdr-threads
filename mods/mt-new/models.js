// Which models an agent can be started with, and how it is told. An agent not
// here shows no picker. Plain functions: tests/test_models.mjs.

const AGENTS = {
  // Names Claude Code turns into the latest of each.
  claude: { models: () => [["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]], args: (model) => ["--model", model] },
  // `cache`: what Codex last said there is, in ~/.codex/models_cache.json.
  codex: { models: (cache) => (cache?.models ?? []).filter((m) => m.slug && m.visibility === "list").map((m) => [m.slug, m.display_name || m.slug]), args: (model) => ["-m", model] },
};

const of = (agent) => (agent?.run && AGENTS[agent.run[0].split("/").pop()]) || null;

/** Whether it can be given a model at all. */
export const takesModel = (agent) => Boolean(of(agent));

/** What to choose from; null is the agent's own default. `picked`: one typed by hand, kept in the list. */
export function modelsOf(agent, cache, picked = null) {
  if (!of(agent)) return [];
  const all = of(agent).models(cache);
  if (picked && !all.some(([model]) => model === picked)) all.push([picked, picked]);
  return [{ model: null, label: "Default" }, ...all.map(([model, label]) => ({ model, label }))];
}

/** A command with the model, if one was picked. */
export const withModel = (argv, agent, model) => (model && of(agent) ? [...argv, ...of(agent).args(model)] : argv);
