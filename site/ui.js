const one = (s) => document.querySelector(s);
const all = (s) => Array.from(document.querySelectorAll(s));

const text = window.acpText;
const languageMenu = one(".languages");
function syncSection() {
  for (const link of all(".languages a, a.original")) {
    link.hash = location.hash;
  }
}
syncSection();
languageMenu.addEventListener("toggle", () => {
  if (!languageMenu.open) return;
  const headings = all("article h2[id], article h3[id]");
  if (!headings.length) return;
  // Scrolling does not change the URL fragment. Prefer the section in view.
  const visible = headings
    .filter((h) => h.getBoundingClientRect().top < 150)
    .at(-1);
  const anchor = headings.find((h) => "#" + h.id === location.hash);
  const inView =
    anchor &&
    anchor.getBoundingClientRect().top >= 0 &&
    anchor.getBoundingClientRect().top < innerHeight;
  for (const link of all(".languages a"))
    link.hash = inView ? location.hash : visible?.id || "";
});
window.addEventListener("hashchange", syncSection);
document.addEventListener("click", (e) => {
  if (!e.target.closest(".languages")) languageMenu.open = false;
});
document.addEventListener("focusin", (e) => {
  if (!languageMenu.contains(e.target)) languageMenu.open = false;
});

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
for (const button of all("button.copy")) {
  button.onclick = async () => {
    const source = button.parentElement.nextElementSibling;
    const status = button.querySelector("span");
    try {
      await navigator.clipboard.writeText(source.textContent);
      status.textContent = text.copied;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      status.textContent = text.highlighted;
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
  if (!matches.querySelector("a")) return;
  selected = (i + matches.children.length) % matches.children.length;
  Array.from(matches.children).forEach((a, j) =>
    a.toggleAttribute("aria-current", j === selected),
  );
  if (scroll) matches.children[selected]?.scrollIntoView({ block: "nearest" });
}
function results() {
  const terms = field.value
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const score = (entry) =>
    terms.reduce((sum, t) => {
      const title = entry.title.normalize("NFKC").toLowerCase();
      return (
        sum +
        (title === t
          ? 10
          : title.includes(t)
            ? 6
            : entry.section.toLowerCase().includes(t)
              ? 3
              : entry.body.normalize("NFKC").toLowerCase().includes(t)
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
    p.textContent = text.empty;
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
  if (e.isComposing || e.keyCode === 229) return;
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
    if (languageMenu.open) {
      languageMenu.open = false;
      one(".languages summary").focus();
    }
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

const themeToggle = one(".theme");
function reflectTheme() {
  const light = document.documentElement.dataset.theme === "light";
  document.querySelector('meta[name="theme-color"]').content = light
    ? "#fff"
    : "#121212";
  themeToggle.setAttribute("aria-pressed", String(!light));
}
themeToggle.onclick = () => {
  const html = document.documentElement;
  html.dataset.theme = html.dataset.theme === "light" ? "dark" : "light";
  try {
    localStorage.setItem("acp-theme", html.dataset.theme);
  } catch {}
  reflectTheme();
};
reflectTheme();
