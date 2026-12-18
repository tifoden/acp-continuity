import { metadata } from "./poppy/metadata.mjs";
import { gateway } from "./gateway.mjs";
import { DurableObject } from "cloudflare:workers";
import { transition } from "./inbox.mjs";
import { serve } from "./server.mjs";
import { nextAlarm, take, settle, perform } from "./hosted.mjs";
import { grants } from "./routes.mjs";

export class Inbox extends DurableObject {
  async exchange(op, data) {
    const db = this.ctx.storage;
    const state = (await db.get("state")) ?? { jobs: [] };
    const value = transition(state, op, data);
    let task;
    if (op === "collect") {
      if (data?.job) settle(state, data.job, data.result, Date.now());
      else task = take(state, Date.now());
    }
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
      const alarm = nextAlarm(state);
      if (Number.isFinite(alarm)) changes.push(db.setAlarm(alarm));
      await Promise.all(changes);
    }
    return task ?? value;
  }

  async alarm() {
    const job = await this.exchange("collect");
    if (!job?.lease) return;
    const result = await perform(job, grants, this.env);
    await this.exchange("collect", { job, result });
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
