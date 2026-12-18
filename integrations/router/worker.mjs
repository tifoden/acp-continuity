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
      if (state.jobs.length) changes.push(db.setAlarm(state.jobs[0].expires));
      await Promise.all(changes);
    }
    return value;
  }

  async alarm() {
    await this.exchange("collect");
  }
}

export default {
  fetch(request, env) {
    return serve(request, env, grants, (channel, op, data) =>
      env.INBOX.getByName(channel).exchange(op, data),
    );
  },
};
