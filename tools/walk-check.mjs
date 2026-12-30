#!/usr/bin/env node
/**
 * Walk/stall macro check: synthetic shift estimation, a synthetic
 * scrolling session (centred sprite, background 1px/frame, optional
 * wall), and live macros against a static test ROM.
 * Run after building the CLI: node tools/walk-check.mjs
 */
import assert from "node:assert";
import { estimateShift } from "../packages/cli/dist/scroll.js";
import { newSession, executeMacro, encodeStreamFrame } from "../packages/cli/dist/agent-server.js";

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
function fakeSession(wallPx = Infinity, sceneAtPx = Infinity) {
  const held = new Set();
  let offset = 0, turnFrames = 0, moving = false;
  const gb = {
    model: "DMG", cpu: { pc: 0, sp: 0 },
    press: (b) => held.add(b), release: (b) => held.delete(b),
    setSkipRender: () => {},
    cartridgeInfo: () => ({ title: "FAKE" }),
    runFrame: () => {
      // Pokemon-like: 1 turn frame before movement, 1px/frame
      // (16 frames/tile), and releasing mid-tile completes the tile.
      if (held.has("right")) { if (turnFrames < 1) turnFrames++; else moving = true; }
      if (moving && offset < wallPx) {
        offset++;
        if (!held.has("right") && offset % 16 === 0) moving = false;
      } else if (!held.has("right")) { moving = false; turnFrames = 0; }
    },
    framebuffer: () => {
      const g = frame(offset, offset >= sceneAtPx ? 5000 : 0);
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
assert.equal(r.results[0].scrollPx, 48, `scrollPx ${r.results[0].scrollPx}`);
assert.equal(r.results[0].overshootPx, 0);
console.log(`walk 3 tiles exact ok (${r.framesAdvanced} frames, scrollPx ${r.results[0].scrollPx})`);

// Strict intent sequence: down/right/up/A shape (right here),
// blocked mid-sequence stops the rest, blind step rejected.
{
  const s = fakeSession(32); s.strict = true;
  r = executeMacro(s, [{ walk: "right", tiles: 2 }, { press: "a", frames: 6 }]);
  assert.equal(r.blocked, false); assert.equal(r.tilesMoved, 2);
  const s2 = fakeSession(32); s2.strict = true;
  r = executeMacro(s2, [{ walk: "right", tiles: 5 }, { press: "a", frames: 6 }]);
  assert.equal(r.blocked, true); assert.equal(r.blockedStep, 0);
  assert.equal(r.results.length, 1, "press after blocked walk must not run");
  assert.throws(() => executeMacro(s2, [{ step: 60 }]), /blind frame-count/);
  assert.throws(() => executeMacro(s2, [{ hold: "right", until: { framesElapsed: 60 } }]), /blind frame-counting/);
  console.log("strict intent sequence ok");
}

// Stream round-trip: PWFR decodes to exactly the framebuffer.
{
  const s = fakeSession();
  const data = encodeStreamFrame(s);
  assert.equal(data.subarray(0, 4).toString(), "PWFR");
  assert.equal(data.readUInt16LE(8), 160); assert.equal(data.readUInt16LE(10), 144);
  const palCount = data.readUInt16LE(14), dataOff = 16 + palCount * 4;
  let px = 0;
  if (data[12] === 2) { let p = dataOff; while (p < data.length) { px += data.readUInt16LE(p); p += 3; } }
  else if (data[12] === 3) px = data.length - dataOff;
  assert.equal(px, 160 * 144, `decoded pixels ${px}`);
  console.log("stream PWFR round-trip ok");
}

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

// Conditional walk: scene change at 3 tiles, normal scroll first.
{
  const s = fakeSession(Infinity, 48); s.strict = true;
  r = executeMacro(s, [{ walk: "right", until: { hashChanges: true }, maxTiles: 10 }, { press: "a", frames: 6 }]);
  assert.equal(r.conditionMet, true, JSON.stringify(r.results));
  assert.ok(r.tilesMoved >= 2 && r.tilesMoved <= 4, `tilesMoved ${r.tilesMoved}`);
  console.log(`conditional walk scene-change ok (tilesMoved ${r.tilesMoved})`);
  // Normal scroll alone must not false-trigger before maxTiles.
  const s2 = fakeSession();
  r = executeMacro(s2, [{ walk: "right", until: { hashChanges: true }, maxTiles: 3 }]);
  assert.equal(r.conditionMet, false);
  console.log("conditional walk no false trigger ok");
  // untilBlocked: wall at 2 tiles is success, sequence continues.
  const s3 = fakeSession(32); s3.strict = true;
  r = executeMacro(s3, [{ walk: "right", untilBlocked: true, maxTiles: 10 }, { press: "a", frames: 6 }]);
  assert.equal(r.conditionMet, true); assert.equal(r.blocked, false);
  assert.equal(r.results.length, 2); assert.equal(r.tilesMoved, 2);
  console.log("conditional walk untilBlocked ok");
}
console.log("walk-check: all ok");
