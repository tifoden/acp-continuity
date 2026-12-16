const one = (s) => document.querySelector(s);
const all = (s) => Array.from(document.querySelectorAll(s));

function toggle(button, target, show) {
  if (!button) return;
  button.setAttribute("aria-expanded", String(show));
  target.classList.toggle("opened", show);
  if (target.id === "mobile") target.hidden = !show;
}
const drawer = one("#contents"),
  menu = one(".menubtn");
for (const button of [drawer, menu].filter(Boolean)) {
  const target = one("#" + button.getAttribute("aria-controls"));
  button.onclick = () => {
    const show = button.getAttribute("aria-expanded") !== "true";
    toggle(menu, one("#mobile"), false);
    toggle(drawer, one("#docsnav"), false);
    toggle(button, target, show);
  };
}
document.addEventListener("click", (e) => {
  if (!e.target.closest("#docsnav,#contents,.menubtn,#mobile")) {
    toggle(menu, one("#mobile"), false);
    toggle(drawer, one("#docsnav"), false);
  }
});
for (const step of all("[data-step]"))
  step.onclick = () => {
    all("[data-step]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b === step)),
    );
    all("[data-panel]").forEach(
      (panel) => (panel.hidden = panel.dataset.panel !== step.dataset.step),
    );
  };
for (const button of all("button.copy")) {
  button.onclick = async () => {
    const source = button.parentElement.nextElementSibling;
    const status = button.querySelector("span");
    try {
      await navigator.clipboard.writeText(source.textContent);
      status.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      status.textContent = "Selected";
    }
    status.hidden = false;
    button.setAttribute("aria-live", "polite");
    clearTimeout(button.reset);
    button.reset = setTimeout(() => (status.hidden = true), 1600);
  };
}
const headings = all("article h2"),
  links = all('.toc a[href^="#"]');
function mark() {
  const current = headings
    .filter((h) => h.getBoundingClientRect().top < 145)
    .at(-1);
  links.forEach((link) =>
    link.classList.toggle("active", current?.id === link.hash.slice(1)),
  );
}
if (links.length) {
  window.addEventListener("scroll", mark, { passive: true });
  mark();
  const rail = one("#docsnav"),
    active = one("#docsnav [aria-current]");
  if (active?.offsetTop > rail.clientHeight - 50)
    rail.scrollTop = active.offsetTop - rail.clientHeight / 2;
}
const dialog = one("#lookup"),
  field = one("#search"),
  matches = one("#matches");
let selected = 0;
function select(i, scroll = false) {
  if (!matches.children.length) return;
  selected = (i + matches.children.length) % matches.children.length;
  Array.from(matches.children).forEach((a, j) =>
    a.toggleAttribute("aria-current", j === selected),
  );
  if (scroll) matches.children[selected]?.scrollIntoView({ block: "nearest" });
}
function results() {
  const terms = field.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const score = (entry) =>
    terms.reduce((sum, t) => {
      const title = entry.title.toLowerCase();
      return (
        sum +
        (title === t
          ? 10
          : title.includes(t)
            ? 6
            : entry.section.toLowerCase().includes(t)
              ? 3
              : entry.body.toLowerCase().includes(t)
                ? 1
                : -100)
      );
    }, 0);
  const items = terms.length
    ? window.acpIndex
        .filter((x) => score(x) > 0)
        .sort((a, b) => score(b) - score(a))
        .slice(0, 12)
    : window.acpIndex.filter((x) => !x.slug.includes("#")).slice(0, 8);
  matches.replaceChildren();
  for (const item of items) {
    const a = document.createElement("a"),
      section = document.createElement("small");
    section.textContent = item.section;
    a.href = document.documentElement.dataset.root + item.slug;
    a.append(section, item.title);
    a.addEventListener("click", () => dialog.close());
    a.addEventListener("pointermove", () => select(items.indexOf(item)));
    matches.append(a);
  }
  if (!items.length) {
    const p = document.createElement("p");
    p.textContent = "No matches. Try “provider”, “MCP” or “offer”.";
    matches.append(p);
  }
  matches.scrollTop = 0;
  select(0);
}
function search() {
  dialog.showModal();
  field.value = "";
  results();
  field.focus();
}
one(".search").onclick = search;
one("#close").onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
field.oninput = results;
document.addEventListener("keydown", (e) => {
  if (dialog.open) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      select(selected + (e.key === "ArrowDown" ? 1 : -1), true);
    }
    if (e.key === "Enter" && document.activeElement === field)
      matches.querySelector("[aria-current]")?.click();
    return;
  }
  if (e.key === "Escape") {
    toggle(menu, one("#mobile"), false);
    toggle(drawer, one("#docsnav"), false);
  }
  if (
    e.key === "/" ||
    ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")
  ) {
    if (e.target.matches("input,textarea,[contenteditable]")) return;
    e.preventDefault();
    search();
  }
});
