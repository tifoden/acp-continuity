import { browserReference } from "./extensions.mjs";
import { nonce } from "./session.mjs";

// Expose only actions to a model. Keep the owner methods and browser in the host.
export async function controls(context, origin, enabled, valid = () => true) {
  let owner = "agent";
  const channel = nonce();
  const install = (initial) =>
    context.addInitScript(
      ({ origin, channel, initial }) => {
        if (location.origin !== origin) return;
        let controller = initial;
        addEventListener(channel, (e) => {
          controller = e.detail;
        });
        Object.defineProperty(navigator, "poppy", {
          value: Object.freeze({
            get controller() {
              return controller;
            },
          }),
        });
      },
      { origin, channel, initial },
    );
  let script = enabled ? await install(owner) : null;
  const page = await context.newPage();
  async function transfer(to) {
    if (owner === to || owner === "closed") throw Error("Invalid transfer");
    owner = "locked";
    if (enabled) {
      await script.dispose();
      script = await install(to);
      for (const frame of page.frames())
        await frame.evaluate(
          ({ channel, to }) =>
            dispatchEvent(new CustomEvent(channel, { detail: to })),
          { channel, to },
        );
    }
    owner = to;
  }
  async function act(selector, action = "read", value) {
    if (owner !== "agent" || !valid()) throw Error("Agent paused");
    const outcome = await page.evaluate(
      ({ selector, action, value, origin, enabled }) => {
        if (
          location.origin !== origin ||
          (enabled && navigator.poppy?.controller !== "agent")
        )
          throw Error("Agent paused");
        const nodes = document.querySelectorAll(selector);
        if (nodes.length !== 1) throw Error("Select one element");
        const node = nodes[0];
        if (action === "read") return { text: node.innerText };
        const control =
          node.closest("label")?.control ??
          node.closest("input,button,textarea,select") ??
          node;
        const form = control.form ?? control.closest("form");
        const mark = "data-poppy-user-step";
        for (const el of [node, control, form]) {
          if (!el) continue;
          const marked = el.closest("[" + mark + "]");
          if (
            marked &&
            !(
              marked === form &&
              form.getAttribute(mark) === "submission" &&
              action === "fill"
            )
          )
            return { handoff: true };
        }
        if (
          action === "fill" &&
          typeof value === "string" &&
          (control instanceof HTMLTextAreaElement ||
            (control instanceof HTMLInputElement &&
              ["text", "search", "email", "tel", "number", "url"].includes(
                control.type,
              ))) &&
          !control.disabled &&
          !control.readOnly
        ) {
          control.value = value;
          control.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (action === "click" && node instanceof HTMLElement)
          node.click();
        else throw Error("Unsupported action");
        return { done: true };
      },
      { selector, action, value, origin, enabled },
    );
    if (outcome.handoff) await transfer("user");
    return outcome;
  }
  const close = async () => {
    owner = "closed";
    await context.close();
  };
  async function visit(path) {
    if (owner !== "agent" || !valid()) throw Error("Agent paused");
    const url = new URL(path, origin);
    if (url.origin !== origin || url.username || url.password)
      throw Error("Wrong origin");
    const r = await page.goto(url.href);
    return r?.status();
  }
  return {
    page,
    host: {
      act,
      visit,
      close,
      take: () => transfer("user"),
      resume: () => transfer("agent"),
    },
  };
}
export async function join(
  engine,
  endpoint,
  enabled,
  authorize,
  valid,
  operations,
) {
  const origin = new URL(endpoint).origin;
  const context = await engine.newContext({
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const { page, host } = await controls(context, origin, enabled, valid);
    const first = await page.goto(endpoint);
    if (
      first?.status() !== 200 ||
      first.request().redirectedFrom() ||
      page.url() !== endpoint
    )
      throw Error("Invalid join page");
    const code = await page.evaluate((endpoint) => {
      const form = document.querySelector("form");
      if (form?.action !== endpoint || form.method !== "post" || form.target)
        return;
      return form.querySelector('input[type="hidden"][name="code"]')?.value;
    }, endpoint);
    if (!code || !valid() || (await authorize(code)).status !== 204 || !valid())
      throw Error("Join refused");
    const [response] = await Promise.all([
      page.waitForNavigation({ timeout: 10000 }),
      page.evaluate(
        ({ code, endpoint }) => {
          const f = document.querySelector("form");
          if (
            location.href !== endpoint ||
            f.action !== endpoint ||
            f.method !== "post" ||
            f.target ||
            new FormData(f).get("code") !== code
          )
            throw Error("Join changed");
          HTMLFormElement.prototype.submit.call(f);
        },
        { code, endpoint },
      ),
    ]);
    if (
      !response?.ok() ||
      response.request().redirectedFrom()?.method() !== "POST" ||
      new URL(page.url()).origin !== origin
    )
      throw Error("Join failed");
    if (operations) {
      const refs = new Set();
      page.on("response", (r) => {
        if (!valid() || refs.size >= 32) return;
        const ref = browserReference(r, origin, operations.sid);
        if (ref) refs.add(ref);
      });
      host.nextOperation = async () => {
        const ref = refs.values().next().value;
        if (!ref) return null;
        const result = await operations.lookup(ref);
        refs.delete(ref);
        return result;
      };
    }
    return host;
  } catch {
    await context.close();
    throw Error("Browser join failed");
  }
}
