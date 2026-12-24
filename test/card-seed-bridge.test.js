import test from "node:test";
import assert from "node:assert/strict";

async function frame(t, edit) {
  const origin = "https://local.example";
  const url = new URL(
    `${origin}/#book=00112233-4455-6677-8899-aabbccddeeff&edition=2024&theme=dark${edit ? "&edit=1" : ""}`,
  );
  const messages = [];
  const parent = {
    postMessage(msg, target) {
      assert.equal(target, origin);
      messages.push(msg);
    },
  };
  const listeners = new Set();
  const window = {
    parent,
    addEventListener(type, fn) {
      assert.equal(type, "message");
      listeners.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.delete(fn);
    },
  };
  const dataset = {};
  const globals = {
    location: url,
    window,
    parent,
    document: { documentElement: { dataset } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const bridge = await import(`../card-bridge.js?edit=${edit}`);
  async function dispatch(data, overrides = {}) {
    await Promise.all(
      [...listeners].map((fn) =>
        fn({ origin, source: parent, data, ...overrides }),
      ),
    );
  }
  const send = (action, overrides) =>
    dispatch({ type: "agencyos:read-v1", action, request: action }, overrides);
  return { bridge, messages, send, dispatch, dataset };
}

test("editing requires a same-origin parent and pins review to the opened character and edition", async (t) => {
  const { bridge, messages, send, dispatch, dataset } = await frame(t, true);
  const card = { localId: "local", edition: "2024" };
  const disconnect = bridge.connect((action) =>
    action === "leave" ? null : { ...card },
  );
  assert.deepEqual(messages.pop(), { type: "agencyos:card-v1", ready: true });
  await send("open", { origin: "https://other.example" });
  await send("open", { source: {} });
  assert.equal(messages.length, 0);
  const theme = { type: "agencyos:theme-v1", theme: "light" };
  await dispatch(theme, { source: {} });
  await dispatch(theme, { origin: "https://other.example" });
  assert.equal(dataset.agencyTheme, "dark");
  await dispatch(theme);
  assert.equal(dataset.agencyTheme, "light");
  await send("review");
  assert.ok(messages.pop().error);
  await send("open");
  assert.deepEqual(messages.pop().card, card);
  await send("open");
  assert.ok(messages.pop().error);
  await send("review");
  assert.deepEqual(messages.pop().card, card);
  card.edition = "2014";
  await send("review");
  assert.ok(messages.pop().error);
  card.edition = "2024";
  card.localId = "other";
  await send("review");
  assert.ok(messages.pop().error);
  await send("leave");
  assert.equal(messages.pop().card, null);
  disconnect();
  await send("review");
  assert.equal(messages.length, 0);
});

test("creation rejects opening a table draft and discards pending replies after disconnect", async (t) => {
  const { bridge, messages, send } = await frame(t, false);
  let finish;
  const disconnect = bridge.connect(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  messages.pop();
  await send("open");
  assert.ok(messages.pop().error);
  const review = send("review");
  await send("leave");
  assert.ok(messages.pop().error);
  disconnect();
  finish({ localId: "local", edition: "2024" });
  await review;
  assert.deepEqual(messages, []);
});
