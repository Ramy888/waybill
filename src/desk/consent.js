// One permission per site per visitor message: the first answer for a site is reused, by the
// Envoy's partner calls and by the check alike, until the next message starts.
function wrap() {
  const { engine, trace } = window.__nsweb, ask = engine.onConsent, answers = new Map();
  trace.addEventListener("event", ({ detail: ev }) => { if (ev.kind === "run" && ev.phase === "start") answers.clear(); });
  engine.onConsent = async info => {
    if (answers.has(info.peerOrigin)) return answers.get(info.peerOrigin);
    const d = await ask(info);
    answers.set(info.peerOrigin, d === "decline" ? "decline" : "allow");
    return d;
  };
}
if (window.__nsweb?.engine?.onConsent) wrap(); else addEventListener("waybill:booted", wrap, { once: true });
