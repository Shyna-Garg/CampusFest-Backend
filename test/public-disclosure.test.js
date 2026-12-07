const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const bcrypt = require("bcryptjs");
const { Types } = require("mongoose");

process.env.JWT_SECRET = randomUUID();
process.env.IMAGE_PUBLIC_KEY = "test-public-key";
process.env.IMAGE_PRIVATE_KEY = "test-private-key";
process.env.IMAGE_URL_ENDPOINT = "https://images.example.invalid";

const app = require("../src/app");
const User = require("../src/models/user.model");
const Event = require("../src/models/event.model");
const Product = require("../src/models/product.model");

test("public catalog, account and admin routes enforce their disclosure boundaries", async (t) => {
  const userId = new Types.ObjectId();
  const eventId = new Types.ObjectId();
  const productId = new Types.ObjectId();
  const password = "synthetic-test-password";
  const user = {
    _id: userId,
    username: "fixture-user",
    email: "fixture@example.invalid",
    password: await bcrypt.hash(password, 4),
    role: "user",
  };
  const event = {
    _id: eventId, createdBy: userId, title: "Fixture event",
    description: "Example event", venue: "Auditorium", category: "Cultural",
    date: new Date("2030-01-01T00:00:00Z"), bannerImage: "/fixture.jpg",
    minTeamSize: 1, maxTeamSize: 3, capacity: null, price: 0, status: "Upcoming",
  };

  function project(document, { projection } = {}) {
    if (!projection) return { ...document };
    const inclusive = Object.values(projection).some(Boolean);
    return Object.fromEntries(Object.entries(document).filter(([key]) => (
      inclusive ? (key === "_id" ? projection._id !== 0 : projection[key] === 1)
        : projection[key] !== 0
    )));
  }

  t.mock.method(User.collection, "find", (_filter, options) => ({
    toArray: async () => [project(user, options)],
  }));
  t.mock.method(User.collection, "findOne", async (_filter, options) => project(user, options));
  t.mock.method(Event.collection, "findOne", async () => ({ ...event }));
  t.mock.method(Event.collection, "find", () => ({ toArray: async () => [{ ...event }] }));
  t.mock.method(Product.collection, "findOne", async () => ({
    _id: productId, name: "Fixture product", createdBy: userId,
  }));

  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const request = (path, options) => fetch(
    `http://127.0.0.1:${server.address().port}/api${path}`, options,
  );

  const detail = await request(`/events/${eventId}`);
  assert.equal(detail.status, 200);
  const detailJson = await detail.json();
  assert.equal(detailJson.success, true);
  assert.deepEqual(detailJson.data, {
    ...event, _id: String(eventId), createdBy: { _id: String(userId) },
    date: event.date.toISOString(),
  });

  const list = await request("/events");
  assert.equal(list.status, 200);
  const listJson = await list.json();
  assert.equal(listJson.count, 1);
  assert.deepEqual(listJson.data, [{ ...detailJson.data, createdBy: String(userId) }]);

  const product = await request(`/products/${productId}`);
  assert.equal(product.status, 200);
  assert.deepEqual((await product.json()).data.createdBy, {
    _id: String(userId), username: user.username,
  });
  assert.equal((await User.findById(userId)).password, undefined);

  const login = (submittedPassword) => request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: submittedPassword }),
  });
  const invalid = await login("incorrect-test-password");
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.has("set-cookie"), false);
  await invalid.json();

  const valid = await login(password);
  assert.equal(valid.status, 200);
  const account = { _id: String(userId), username: user.username, email: user.email, role: "user" };
  assert.deepEqual((await valid.json()).data, account);
  const setCookie = valid.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/i);
  const headers = { cookie: setCookie.split(";")[0] };

  const profile = await request("/auth/profile", { headers });
  assert.equal(profile.status, 200);
  assert.deepEqual((await profile.json()).data, account);

  for (const [options, status] of [[undefined, 401], [{ headers }, 403]]) {
    const admin = await request("/orders/admin/all", options);
    assert.equal(admin.status, status);
    await admin.json();
  }
});
