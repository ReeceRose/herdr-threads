// How hard an agent thinks: the levels it takes when started, and how it is
// told. An agent not here has no such setting to give, and shows no picker.
// Plain functions: tests/test_effort.mjs.

const LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
const AGENTS = {
  claude: { levels: ["low", "medium", "high", "xhigh", "max"], args: (level) => ["--effort", level] },
  codex: { levels: ["low", "medium", "high", "xhigh"], args: (level) => ["-c", `model_reasoning_effort=${level}`] },
};

const of = (agent) => (agent?.run && AGENTS[agent.run[0].split("/").pop()]) || null;

/** What to choose from; null is the agent's own default. Empty: no choice. */
export const levels = (agent) => (of(agent) ? [null, ...of(agent).levels].map((level) => ({ level, label: level ? LABELS[level] : "Default" })) : []);

/** The agent's command, with the level unless that is the default or not one of its. */
export function command(agent, level) {
  const a = of(agent);
  return a?.levels.includes(level) ? [...agent.run, ...a.args(level)] : agent.run;
}
