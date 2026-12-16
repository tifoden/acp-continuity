const byId = (id) => document.getElementById(id);
const rows = [...document.querySelectorAll("#listings .listing")];
function filter() {
  const term = byId("entry-query").value.toLowerCase().trim();
  const locale = byId("entry-locale").value,
    kind = byId("entry-kind").value;
  let count = 0;
  for (const row of rows) {
    const data = row.dataset;
    const expired =
      data.kind === "provider" &&
      !(Date.now() < Date.parse(data.reviewed) + 90 * 86400000);
    const match =
      row.textContent.toLowerCase().includes(term) &&
      (!kind || data.kind === kind) &&
      (!locale || data.locales.split(" ").includes(locale));
    row.hidden = expired || !match;
    if (!row.hidden) count++;
    if (data.kind === "sandbox") {
      const link = row.querySelector("a"),
        url = new URL(link.href);
      if (locale) url.searchParams.set("task", locale);
      else if (data.locales === "en") url.searchParams.set("task", "en");
      else url.searchParams.delete("task");
      link.href = url.href;
    }
  }
  byId("matches-count").textContent = count + " " + window.acpText.results;
  byId("none-found").hidden = !!count;
}
document
  .querySelectorAll(".filters input,.filters select")
  .forEach((e) => e.addEventListener("input", filter));
filter();
