// What the "Pull request" button does. `exec` is Herdr's, `at` { cwd, on },
// `visit` opens a link here; tests/test_pull.mjs passes its own.

const last = (r) => (r.stderr || r.stdout || "gh failed").trim().split("\n").pop();

/** Opens the branch's pull request if it has an open one, else GitHub's page to
 *  create it. Returns what went wrong, or "". */
export async function pullRequest(exec, visit, at) {
  const seen = await exec("gh", ["pr", "view", "--json", "state,url"], at);
  if (seen.code === 0) {
    const pr = JSON.parse(seen.stdout);
    if (pr.state === "OPEN") {
      visit(pr.url);
      return "";
    }
  } else if (!/no pull requests found/i.test(seen.stderr)) return last(seen);
  const create = ["pr", "create", "--web"];
  let r = await exec("gh", [...create, "--fill"], at);
  // The commit messages go in the link, and there can be too many for one.
  if (r.code !== 0 && /maximum URL length/i.test(r.stderr)) r = await exec("gh", create, at);
  return r.code === 0 ? "" : last(r);
}
