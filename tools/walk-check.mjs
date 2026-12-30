#!/usr/bin/env node
/**
 * Walk/stall macro check: synthetic shift estimation, a synthetic
 * scrolling session (centred sprite, background 1px/frame, optional
 * wall), and live macros against a static test ROM.
 * Run after building the CLI: node tools/walk-check.mjs
 */
import assert from "node:assert";
import { estimateShift } from "../packages/cli/dist/scroll.js";
import { newSession, executeMacro } from "../packages/cli/dist/agent-server.js";

const W = 160, H = 144;
// Deterministic non-periodic texture.
function texture(x, y) {
  let v = (x * 374761393 + y * 668265263) >>> 0;
  v = (v ^ (v >> 13)) * 1274126177 >>> 0;
  return ((v ^ (v >> 16)) & 3) * 85;
}
function frame(offsetX, offsetY, sprite = true) {
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) g[y * W + x] = texture(x + offsetX, y + offsetY);
  if (sprite) // centred static sprite: must not anchor the match
    for (let y = 64; y < 80; y++)
      for (let x = 72; x < 88; x++) g[y * W + x] = 0;
  return g;
}

// 1. Shift estimation, all four directions + no-scroll.
assert.equal(estimateShift(frame(0, 0), frame(2, 0), W, H, "x", -1).shift, -2);
assert.equal(estimateShift(frame(0, 0), frame(-6, 0), W, H, "x", 1).shift, 6);
assert.equal(estimateShift(frame(0, 0), frame(0, 4), W, H, "y", -1).shift, -4);
assert.equal(estimateShift(frame(0, 0), frame(0, -3), W, H, "y", 1).shift, 3);
assert.equal(estimateShift(frame(0, 0), frame(0, 0), W, H, "x", -1).shift, 0);
console.log("shift estimation ok");

// 2. Synthetic session: background scrolls 1px/frame while a
// direction is held, until an optional wall at wallPx.
function fakeSession(wallPx = Infinity) {
  const held = new Set();
  let offset = 0;
  const gb = {
    model: "DMG", cpu: { pc: 0, sp: 0 },
    press: (b) => held.add(b), release: (b) => held.delete(b),
    setSkipRender: () => {},
    cartridgeInfo: () => ({ title: "FAKE" }),
    runFrame: () => { if (held.has("right") && offset < wallPx) offset++; },
    framebuffer: () => {
      const g = frame(offset, 0);
      const rgba = new Uint8Array(W * H * 4);
      for (let i = 0; i < W * H; i++) {
        rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g[i];
        rgba[i * 4 + 3] = 255;
      }
      return rgba;
    },
  };
  return {
    gb, romPath: "fake", frame: 0, held: new Set(), listeners: new Set(),
    peers: new Set(), room: "test", copilot: false, chatEnabled: false,
    chatInbox: [], nextChatId: 1, chatRate: new Map(), lastStreamHash: "",
    statsStartMs: Date.now(), statsFrame0: 0, decisions: 0,
    interventions: 0, chatMessages: 0, commandRunning: false,
    lastAutosaveFrame: -1,
  };
}

let r = executeMacro(fakeSession(), [{ walk: "right", tiles: 3 }]);
assert.equal(r.blocked, false);
assert.equal(r.tilesMoved, 3);
assert.ok(r.framesAdvanced >= 45 && r.framesAdvanced <= 70, `frames ${r.framesAdvanced}`);
console.log(`walk 3 tiles ok (${r.framesAdvanced} frames, scrollPx ${r.results[0].scrollPx})`);

// Wall after 2 tiles: walk 5 must stop early, blocked, tilesMoved 2.
r = executeMacro(fakeSession(32), [{ walk: "right", tiles: 5 }]);
assert.equal(r.blocked, true);
assert.equal(r.tilesMoved, 2);
assert.ok(r.framesAdvanced < 140, `frames ${r.framesAdvanced}`);
console.log(`walk into wall ok (blocked after ${r.framesAdvanced} frames, tilesMoved ${r.tilesMoved})`);

// Hold into a wall: stall detection ends it, not framesElapsed 600.
r = executeMacro(fakeSession(0), [{ hold: "right", until: { framesElapsed: 600 }, maxFrames: 900 }]);
assert.equal(r.blocked, true);
assert.ok(r.framesAdvanced <= 48, `frames ${r.framesAdvanced}`);
console.log(`hold stall ok (blocked after ${r.framesAdvanced} frames)`);

// Hold with stallFrames:0 keeps exact framesElapsed semantics.
r = executeMacro(fakeSession(0), [{ hold: "right", until: { framesElapsed: 60 }, maxFrames: 900, stallFrames: 0 }]);
assert.equal(r.blocked, false);
assert.equal(r.framesAdvanced, 60);
console.log("hold stall opt-out ok");

// 3. Live static ROM: hold/walk right must report blocked early.
const s = await newSession("tools/shootout-reference/testroms/acid/dmg-acid2.gb");
executeMacro(s, [{ step: 120 }]);
r = executeMacro(s, [{ hold: "right", until: { framesElapsed: 600 }, maxFrames: 900 }]);
assert.equal(r.blocked, true);
assert.ok(r.framesAdvanced <= 60, `frames ${r.framesAdvanced}`);
r = executeMacro(s, [{ walk: "right", tiles: 3 }]);
assert.equal(r.blocked, true);
assert.equal(r.tilesMoved, 0);
console.log(`live static ROM ok (hold blocked ${r.framesAdvanced} frames)`);

console.log("walk-check: all ok");
