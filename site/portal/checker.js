import { checkBody, parse } from "./validate.js";
import { inspectReport } from "./proof.js";
import card from "../../spec/fixtures/card.json";
import request from "../../spec/fixtures/propose.json";
import reply from "../../spec/fixtures/offer.json";
import error from "../../spec/fixtures/error.json";
import home from "../../spec/evidence/python.json";
import provider from "../../spec/evidence/provider.json";

const get = (id) => document.getElementById(id);
const t = window.acpText;
const editor = get("body-json"),
  direction = get("direction");
function result(node, status, message) {
  node.dataset.result = status;
  node.textContent = message;
}
function check() {
  const note = get("body-result");
  try {
    const problem = checkBody(parse(editor.value), direction.value);
    result(
      note,
      problem ? "fail" : "pass",
      problem ? t.invalid + " · " + problem : t.shapePass,
    );
  } catch {
    result(note, "fail", t.badJson);
  }
}
function loadExample() {
  editor.value = JSON.stringify(
    { Request: request, Reply: reply, Card: card, Error: error }[
      direction.value
    ],
    null,
    2,
  );
  check();
}
get("validate").onclick = check;
get("load-example").onclick = loadExample;
direction.onchange = check;
editor.oninput = () => result(get("body-result"), "", "");
loadExample();

function show(data, source) {
  const summary = get("report-summary"),
    detail = get("checks");
  detail.replaceChildren();
  try {
    const report = inspectReport(data);
    result(
      summary,
      report.status,
      [
        source,
        report.role === "home" ? t.home : t.provider,
        t[report.status],
        report.passed + " " + t.passed,
        report.failed + " " + t.failed,
        report.missing + " " + t.skipped,
      ].join(" · "),
    );
    for (const group of report.groups) {
      const row = document.createElement("div");
      const label = document.createElement("code");
      label.textContent = group.name;
      const status = document.createElement("span");
      const state = group.failed.length
        ? "fail"
        : group.missing.length
          ? "partial"
          : "pass";
      result(
        status,
        state,
        state === "pass"
          ? group.passed + " / " + group.passed
          : t[state] + " · " + [...group.failed, ...group.missing].join(", "),
      );
      row.append(label, status);
      detail.append(row);
    }
  } catch {
    result(summary, "fail", t.badReport);
  }
}
get("home-example").onclick = () => show(home, t.sample);
get("provider-example").onclick = () => show(provider, t.sample);
get("report-file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 1048576) throw new Error();
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    show(parse(raw), t.localReport);
  } catch {
    show(null, t.localReport);
  }
  e.target.value = "";
};
show(home, t.sample);
