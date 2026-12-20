import {
  timeline,
  observeWake,
  probe,
  authority,
  control,
  signedTransition,
} from "./cloud-signed.mjs";
import {
  scheduleDelivery,
  takeDelivery,
  delivered,
  sendDelivery,
} from "./delivery.mjs";
import { metadata } from "./poppy/metadata.mjs";
import { gateway } from "./gateway.mjs";
import { DurableObject } from "cloudflare:workers";
import { transition } from "./inbox.mjs";
import { serve } from "./server.mjs";
import { nextAlarm, take, settle, perform } from "./hosted.mjs";
import { grants } from "./routes.mjs";

export class Inbox extends DurableObject {
  #listeners = new Set();
  receiptTimeline() {
    return timeline(this.ctx.storage);
  }
  keyProbe() {
    return this.ctx.blockConcurrencyWhile(() => probe(this));
  }
  keyOperation(op, rev, body) {
    return this.ctx.blockConcurrencyWhile(() =>
      authority(this.ctx.storage, op, rev, body),
    );
  }
  async exchange(op, data) {
    if (["enqueue", "claim", "complete", "result"].includes(op)) {
      return this.ctx.blockConcurrencyWhile(() => this.#run(op, data, true));
    }
    return this.#run(op, data, false);
  }
  async #run(op, data, signed) {
    const db = this.ctx.storage;
    const state = (await db.get("state")) ?? { jobs: [] };
    const value = signed
      ? await signedTransition(this, state, op, data ?? {}, transition)
      : transition(state, op, data);
    if (op === "watch" && observeWake(state, value))
      await db.put("state", state);
    let task;
    if (op === "collect") {
      if (data?.job) settle(state, data.job, data.result, Date.now());
      else if (data?.ack) delivered(state, data.ack);
      else task = take(state, Date.now()) ?? takeDelivery(state, Date.now());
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
      scheduleDelivery(state, Date.now());
      const changes = [db.put("state", state)];
      const alarm = nextAlarm(state);
      if (Number.isFinite(alarm)) changes.push(db.setAlarm(alarm));
      await Promise.all(changes);
    }
    for (const listener of this.#listeners) listener(state);
    if (
      op === "ops:prepare" &&
      data.hosted &&
      data.waitMs > 0 &&
      value.status === "approval_required" &&
      this.#listeners.size < 20
    ) {
      return new Promise((resolve) => {
        const done = (s) => {
          const info = transition(s, "ops:status", data);
          if (
            info.revision === value.revision &&
            ["queued", "claimed", "approval_required"].includes(info.status)
          )
            return;
          this.#listeners.delete(done);
          clearTimeout(timer);
          resolve(
            info.revision === value.revision
              ? { ...info, delivery: "inline" }
              : { status: "conflict" },
          );
        };
        const timer = setTimeout(() => {
          this.#listeners.delete(done);
          resolve(this.exchange("ops:status", data));
        }, data.waitMs);
        this.#listeners.add(done);
        db.get("state").then(done);
      });
    }
    return task ?? value;
  }

  async alarm() {
    const job = await this.exchange("collect");
    if (job?.event) {
      if (await sendDelivery(job, grants, this.env).catch(() => false))
        await this.exchange("collect", { ack: job });
      return;
    }
    if (!job?.lease) return;
    const result = await perform(job, grants, this.env);
    await this.exchange("collect", { job, result });
  }
}

export default {
  fetch(request, env, ctx) {
    const admin = control(request, env, grants);
    if (admin) return admin;
    const document = metadata(request, env);
    if (document) return document;
    const response = gateway(request, env, ctx, grants);
    if (response) return response;
    return serve(request, env, grants, (channel, op, data) =>
      env.INBOX.getByName(channel).exchange(op, data),
    );
  },
};
