import assert from "node:assert/strict";
export async function checkEvents(c) {
  const conversation = await c
    .conversation()
    .start(
      "What is the public return policy? Please answer without looking up an order or involving a person.",
    );
  const received = [];
  try {
    for (let i = 0; i < 6; i++) {
      const state = await conversation.read((event) => received.push(event), {
        wait: 4,
      });
      if (
        state.closed ||
        (!state.working && received.some((e) => e.message?.role === "company"))
      )
        break;
    }
    assert.ok(
      received.some(
        (e) => e.message?.role === "company" && e.message.text?.length > 0,
      ),
    );
    assert.ok(received.some((e) => e.message?.role === "user"));
    const before = conversation.checkpoint();
    assert.ok(before.cursor);
    const resumed = c.conversation().resume(conversation.conversation, before);
    await resumed.read((event) => assert.ok(!before.seen.includes(event.id)));
    console.log(
      "Company reply and resume OK",
      received.map((e) => e.type),
    );
  } finally {
    await conversation.close();
    const state = await conversation.read(() => {});
    assert.ok(state.closed);
    console.log("Conversation closed");
  }
}
