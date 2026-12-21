import { open, options, guard } from "./core.mjs";
import { isDeepStrictEqual as same } from "node:util";

// Only reviewed bindings are launched. A policy edit never grants a new process.
export async function live(file, base, history) {
  let settings = base,
    stopped = false,
    timer;
  const current = () => !stopped && same(options(file), settings);
  const session = await open(base.grants, {
    ...base,
    diagnose: true,
    history,
    current,
  });
  function sync() {
    const next = options(file);
    guard(
      !stopped &&
        same(next.grants, base.grants) &&
        same(next.native, base.native) &&
        !!next.policy.history === !!base.policy.history,
    );
    if (!same(next.policy, settings.policy)) {
      session.updatePolicy(next.policy);
      settings = next;
    }
  }
  return {
    start(notify) {
      let delay = 2000;
      const tick = async () => {
        try {
          sync();
          if (session.missing) {
            const before = session.missing;
            await session.rediscover();
            if (before > session.missing) {
              delay = 2000;
              if (!stopped) await notify();
            } else delay = Math.min(60000, delay * 2);
          }
        } catch {
          delay = Math.min(60000, delay * 2);
        } finally {
          if (!stopped && session.missing)
            timer = setTimeout(tick, delay).unref();
        }
      };
      if (session.missing) timer = setTimeout(tick, delay).unref();
    },
    get tools() {
      sync();
      return session.tools;
    },
    async call(...args) {
      sync();
      return session.call(...args);
    },
    async close() {
      stopped = true;
      clearTimeout(timer);
      await session.close();
      history?.close();
    },
  };
}
