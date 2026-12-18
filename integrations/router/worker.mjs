import { metadata } from "./poppy/metadata.mjs";
import { gateway } from "./gateway.mjs";
import { DurableObject } from "cloudflare:workers";
import { transition } from "./inbox.mjs";
import { serve } from "./server.mjs";
import { grants } from "./routes.mjs";

export class Inbox extends DurableObject {
  async exchange(op, data) {
    const db = this.ctx.storage;
    const state = (await db.get("state")) ?? { jobs: [] };
    const value = transition(state, op, data);
    if (
      ![
        "ops:catalog",
        "ops:inspect",
        "ops:status",
        "observe:read",
        "observe:revision",
        "catalog",
        "watch",
        "personal:inspect",
        "personal:published",
      ].includes(op) &&
      (op !== "result" || value.status === "completed")
    ) {
      const changes = [db.put("state", state)];
      const alarm = Math.min(
        ...state.jobs.map((x) => x.expires),
        ...(state.operations ?? []).map((x) => x.until),
      );
      if (Number.isFinite(alarm)) changes.push(db.setAlarm(alarm));
      await Promise.all(changes);
    }
    return value;
  }

  async alarm() {
    await this.exchange("collect");
  }
}

export default {
  fetch(request, env, ctx) {
    const document = metadata(request, env);
    if (document) return document;
    const response = gateway(request, env, ctx, grants);
    if (response) return response;
    return serve(request, env, grants, (channel, op, data) =>
      env.INBOX.getByName(channel).exchange(op, data),
    );
  },
};
