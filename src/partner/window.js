// A partner's own window for a write another site asked for (the sponsor's "action in the partner's
// own window"). The bridge runs it only in a top-level window the visitor opened. It shows what will
// happen and waits for Confirm or Cancel; there are no personal fields, so nothing typed goes back.
export function confirmWindow({ site, title, intro, lines, confirm }) {
  const el = (tag, text, cls) => Object.assign(document.createElement(tag), text != null ? { textContent: text } : {}, cls ? { className: cls } : {});
  document.title = `${site}: ${title}`;
  const css = el("link"); css.rel = "stylesheet"; css.href = new URL("partner.css", import.meta.url).href; document.head.append(css);
  const header = el("header", null, "site"), main = el("main", null, "window"), form = el("form"), card = el("section", null, "panel");
  header.append(el("span", site, "brand"));
  for (const line of lines) card.append(el("p", line));
  const ok = el("button", confirm), cancel = el("button", "Cancel", "secondary"), actions = el("div", null, "actions");
  ok.type = "submit"; cancel.type = "button"; actions.append(ok, cancel); form.append(actions);
  main.append(el("h1", title), el("p", intro, "lead"), card, form);
  document.body.replaceChildren(header, main);
  return new Promise(resolve => {
    const done = (yes, text) => { form.remove(); main.append(el("p", text, "done")); resolve(yes); };
    form.onsubmit = e => { e.preventDefault(); done(true, "Done. You can close this window."); };
    cancel.onclick = () => done(false, "Cancelled. Nothing was changed.");
  });
}
