// Sends a message to an agent that is running, as if typed there.
// install.py copies this file into each mod, as it does ui.js.
// `exec` is Herdr's; tests/test_send.mjs passes its own.

const LONGEST = 300e3; // hc waits for a draft being written there, 60 s unless configured

// hc's errors that come before anything is typed.
const REFUSED = {
  blocked: "It is waiting for your answer. Answer it, then send again.",
  status_mismatch: "It was just starting or finishing something. Send again.",
  not_found: "Its terminal is gone.",
  finished: "Its terminal has ended.",
};

function failure(r) {
  let error = null;
  for (const text of [r.stderr, r.stdout]) {
    try {
      error ??= JSON.parse(text).error;
    } catch {} // not hc's own words
  }
  const why = REFUSED[error?.kind];
  if (why) return { sent: false, why };
  return { sent: null, why: error?.message ?? (r.stderr.trim().split("\n").pop() || `hc stopped with ${r.code}`) };
}

/** { sent: true }, or `sent` false (nothing was typed) or null (it may have
 *  arrived all the same) with `why`. Tries once: sending again is up to the
 *  person. A program that isn't an agent gets nothing, since a shell would run it. */
export async function send(exec, terminal, text) {
  let state;
  try {
    const r = await exec("hc", ["get", terminal, "--json"]);
    if (r.code !== 0) return { ...failure(r), sent: false };
    state = JSON.parse(r.stdout).status?.state;
  } catch (error) {
    return { sent: false, why: String(error?.message ?? error) };
  }
  if (!state) return { sent: false, why: "No agent is running there any more." };
  // Only typed if it still is what it was, where hc can check that.
  const only = state === "idle" || state === "working" ? ["--if", state] : [];
  try {
    const r = await exec("hc", ["send", ...only, "--json", "--", terminal, text], { timeout: LONGEST });
    return r.code === 0 ? { sent: true } : failure(r);
  } catch (error) {
    return { sent: null, why: String(error?.message ?? error) };
  }
}
