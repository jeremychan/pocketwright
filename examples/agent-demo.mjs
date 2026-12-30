// Demo agent: drives a Pocketwright agent server while a human watches
// the spectator page side by side (screen + command feed).
//
//   terminal 1: pocketwright serve game.gb --record session.jsonl
//   browser:    http://localhost:8317/
//   terminal 2: node examples/agent-demo.mjs [base-url]
//
// The agent boots the game, presses start, walks a little square with
// the D-pad, taps A/B, and reports the final frame hash. Every command
// shows up live in the spectator feed and in the JSONL recording,
// which `pocketwright replay game.gb session.jsonl` can re-execute.

const base = process.argv[2] ?? "http://localhost:8317";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cmd(path, body = {}) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error ?? res.status}`);
  console.log(`${path} ${JSON.stringify(body)} -> frame ${data.frame} hash ${data.hash}`);
  return data;
}

const state = await (await fetch(base + "/state")).json();
console.log(`connected: ${state.title} (${state.model}) at frame ${state.frame}`);
console.log(`watch live at ${base}/`);

await cmd("/step", { frames: 180 });                 // boot / title screen
await sleep(600);
await cmd("/press", { button: "start", frames: 12 });
await sleep(600);
await cmd("/step", { frames: 120 });
for (const dir of ["right", "down", "left", "up"]) {  // walk a square
  await cmd("/press", { button: dir, frames: 30 });
  await sleep(400);
}
await cmd("/press", { button: "a", frames: 12 });
await sleep(400);
await cmd("/press", { button: "b", frames: 12 });
await cmd("/step", { frames: 60 });

const end = await (await fetch(base + "/state")).json();
console.log(`done: frame ${end.frame} hash ${end.hash} pc=0x${end.pc.toString(16)}`);
console.log(`screenshot: ${base}/screen.png`);
