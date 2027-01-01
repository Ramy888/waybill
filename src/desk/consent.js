// One permission per site per visitor message: the first answer for a site is reused, by the
// Envoy's partner calls and by the check alike, until the next message starts.
// The check's own questions also stop the message's 90 s clock, as the runtime's partner questions do:
// the time the visitor takes to answer is theirs, not the AI's.
function wrap() {
  const { engine, trace } = window.__nsweb, ask = engine.onConsent, answers = new Map(), makeCtx = engine._makeCtx, request = engine.requestConsent;
  let message = null;
  engine._makeCtx = o => { message = o.composition ?? message; return makeCtx.call(engine, o); };
  engine.requestConsent = (info, composition = message) => request.call(engine, info, composition);
  trace.addEventListener("event", ({ detail: ev }) => { if (ev.kind === "run" && ev.phase === "start") answers.clear(); });
  engine.onConsent = async info => {
    if (answers.has(info.peerOrigin)) return answers.get(info.peerOrigin);
    const waiting = label => dispatchEvent(new CustomEvent("waybill:asking", { detail: label })); // the card on the desk says so when the chat is closed
    waiting(info.peerLabel || info.peerOrigin);
    let d; try { d = await ask(info); } finally { waiting(""); }
    answers.set(info.peerOrigin, d === "decline" ? "decline" : "allow");
    return d;
  };
}
if (window.__nsweb?.engine?.onConsent) wrap(); else addEventListener("waybill:booted", wrap, { once: true });
