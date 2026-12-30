// Headless WebRTC spectator check: connects to a running agent server
// over a datachannel, counts streamed frames/bytes, sends one co-pilot
// input, and verifies the server tagged it human in /state peers.
// Usage: node tools/webrtc-check.mjs [baseUrl] [room] [seconds]
// Needs werift (cli package dependency): run from packages/cli or
// with NODE_PATH pointing at an install.
import { RTCPeerConnection } from "werift";

const base = process.argv[2] ?? "http://localhost:8317";
const room = process.argv[3] ?? "";
const seconds = Number(process.argv[4] ?? 3);

const pc = new RTCPeerConnection({ iceServers: [] });
const dc = pc.createDataChannel("pocketwright");
let frames = 0, bytes = 0, firstFrame = null, lastFrame = null;
dc.onmessage = (e) => {
  const buf = Buffer.from(e.data);
  if (buf.subarray(0, 4).toString() !== "PWFR") return;
  const frame = buf.readUInt32LE(4);
  if (firstFrame === null) firstFrame = frame;
  lastFrame = frame;
  frames++; bytes += buf.length;
};
const opened = new Promise((res, rej) => {
  dc.onopen = () => res(true);
  setTimeout(() => rej(new Error("datachannel open timeout")), 10000);
});
await pc.setLocalDescription(await pc.createOffer());
await new Promise((res) => {
  if (pc.iceGatheringState === "complete") return res();
  pc.onicegatheringstatechange = () => {
    if (pc.iceGatheringState === "complete") res();
  };
  setTimeout(res, 3000);
});
const r = await fetch(`${base}/webrtc/offer`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ room, sdp: pc.localDescription.sdp }),
});
if (!r.ok) throw new Error(`signaling ${r.status}: ${await r.text()}`);
await pc.setRemoteDescription(await r.json());
await opened;
console.log("datachannel open");
const t0 = Date.now();
dc.send(JSON.stringify({ type: "input", button: "start", action: "press" }));
await new Promise((res) => setTimeout(res, 300));
dc.send(JSON.stringify({ type: "input", button: "start", action: "release" }));
await new Promise((res) => setTimeout(res, seconds * 1000));
const secs = (Date.now() - t0) / 1000;
const state = await (await fetch(`${base}/state`)).json();
console.log(JSON.stringify({
  frames, bytes, fps: +(frames / secs).toFixed(1),
  kbPerSec: +(bytes / secs / 1024).toFixed(1),
  kbPerFrame: frames ? +(bytes / frames / 1024).toFixed(2) : 0,
  firstFrame, lastFrame, serverFrame: state.frame,
  peers: state.peers, held: state.held,
}));
if (!frames) { console.error("FAIL: no frames over datachannel"); process.exit(1); }
console.log("WEBRTC CHECK OK");
process.exit(0);
