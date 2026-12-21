// Loaded as a classic script, including when opened directly from disk.
const langLink = document.querySelector<HTMLAnchorElement>("#language");
if (langLink) {
  const target = langLink.href;
  function update() {
    if (langLink) langLink.href = target + location.hash;
  }
  update();
  window.addEventListener("hashchange", update);
  try {
    localStorage.setItem("tgam-help-language", document.documentElement.lang);
  } catch {
    /* file URLs may disable storage */
  }
}
const search = document.querySelector("input"),
  output = document.querySelector("output");
search?.addEventListener("input", () => {
  if (!output) return;
  output.replaceChildren();
  const term = search.value.trim().toLowerCase();
  if (!term) return;
  for (const node of document.querySelectorAll<HTMLElement>(
    "main p,main tr,main pre,main li,main h2,main h3",
  )) {
    const text = node.innerText,
      at = text.toLowerCase().indexOf(term);
    if (at === -1) continue;
    const link = document.createElement("button");
    link.textContent = text.slice(Math.max(0, at - 30), at + 70);
    link.onclick = () => {
      node.scrollIntoView({ block: "center" });
      node.animate(
        [{ background: "#c18e36" }, { background: "transparent" }],
        1800,
      );
    };
    output.append(link);
  }
  if (!output.childNodes.length)
    output.textContent =
      document.documentElement.lang === "pt-BR"
        ? "Sem resultados"
        : "No results";
});
for (const button of document.querySelectorAll("pre button"))
  button.addEventListener("click", () => {
    const code = button.nextElementSibling;
    if (!code) return;
    const selectText = () => {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    if (!("clipboard" in navigator)) {
      selectText();
      return;
    }
    const original = button.textContent;
    void navigator.clipboard.writeText(code.textContent).then(() => {
      button.textContent = "✓";
      setTimeout(() => {
        button.textContent = original;
      }, 1500);
    }, selectText);
  });
