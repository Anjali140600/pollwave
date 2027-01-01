import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const account = () => ({
  name: "test_" + randomUUID().slice(0, 8),
  password: randomUUID(),
});
const post = (client, path, data = {}) =>
  client.post("/api" + path, { data, headers: { "X-Pollwave": "1" } });
const draft = {
  question: "Where should we meet?",
  options: ["Garden", "Cafe"],
};

test("creator, mobile audience and live closure", async ({ browser, page }) => {
  const user = account();
  await page.goto("/");
  await page.getByLabel("Your question").fill(draft.question);
  await page.getByLabel("Remove option 3").click();
  await page.getByPlaceholder("Option 1").fill("Garden");
  await page.getByPlaceholder("Option 2").fill("Cafe");
  await page.getByText("Create poll", { exact: true }).click();
  await page.getByText("New here?", { exact: false }).click();
  await page.getByLabel("Username").fill(user.name);
  await page.getByLabel("Password").fill(user.password);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page.getByText("Create poll", { exact: true }).click();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  const link = await page.getByLabel("Poll link").inputValue();
  expect(link).toBe(page.url());
  const mobile = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  await mobile.goto(link);
  await expect(mobile.getByText("Live", { exact: true })).toBeVisible();
  await expect(mobile.getByText("Close poll")).toHaveCount(0);
  expect(
    await mobile.evaluate(() => document.documentElement.scrollWidth),
  ).toBe(375);
  await mobile.getByRole("button", { name: /Garden/ }).click();
  await mobile.getByText("Submit vote").click();
  await expect(page.locator(".bar .meta")).toHaveText("1 vote", {
    timeout: 3500,
  });
  await expect(mobile.getByText(/Vote recorded/)).toBeVisible();
  await mobile.reload();
  await expect(mobile.getByText(/Vote recorded/)).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByText("Close poll").click();
  await expect(mobile.getByText("Closed", { exact: true })).toBeVisible({
    timeout: 3500,
  });
  await mobile.close();
  await page.getByText("My polls").click();
  await expect(page.getByRole("dialog")).toContainText(draft.question);
});

test("access control, validation, atomic counts and persistence", async ({
  playwright,
  baseURL,
  request,
}) => {
  const user = account();
  expect((await request.post("/api/signup", { data: user })).status()).toBe(
    403,
  );
  expect((await post(request, "/polls", draft)).status()).toBe(401);
  expect((await post(request, "/signup", user)).status()).toBe(200);
  expect((await post(request, "/logout")).status()).toBe(204);
  expect((await post(request, "/polls", draft)).status()).toBe(401);
  expect((await post(request, "/login", user)).status()).toBe(200);
  for (const options of [["A"], ["x", " X "], ["a", " "], Array(9).fill("a")]) {
    expect(
      (await post(request, "/polls", { ...draft, options })).status(),
    ).toBe(400);
  }
  const poll = await (await post(request, "/polls", draft)).json();
  const path = "/polls/" + poll.id;
  const voters = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const client = await playwright.request.newContext({ baseURL });
      await client.get("/api/me");
      return client;
    }),
  );
  expect((await post(voters[0], "/signup", account())).status()).toBe(200);
  expect((await post(voters[0], path + "/close")).status()).toBe(409);
  expect((await post(voters[0], path + "/vote", { choice: -1 })).status()).toBe(
    400,
  );
  expect((await post(voters[0], path + "/vote", { choice: 2 })).status()).toBe(
    409,
  );
  const results = await Promise.all(
    voters.flatMap((v, i) =>
      [0, 1].map(() => post(v, path + "/vote", { choice: i % 2 })),
    ),
  );
  expect(results.filter((r) => r.status() === 204)).toHaveLength(20);
  expect(results.filter((r) => r.status() === 409)).toHaveLength(20);
  const view = await (await request.get("/api" + path)).json();
  expect(view.data.counts).toEqual([10, 10]);
  expect(view.data.votes).toBeUndefined();
  expect((await post(request, path + "/close")).status()).toBe(204);
  await request.get("/api/me");
  expect((await post(request, path + "/vote", { choice: 0 })).status()).toBe(
    409,
  );
  await Promise.all(voters.map((v) => v.dispose()));
});

test("signing in on a shared page restores controls and closure stops reads", async ({
  page,
  request,
}) => {
  const user = account();
  await post(request, "/signup", user);
  const poll = await (await post(request, "/polls", draft)).json();
  await page.goto("/p/" + poll.id);
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Username").fill(user.name);
  await page.getByLabel("Password").fill(user.password);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page.getByText("Close poll")).toBeVisible({ timeout: 3500 });
  await post(request, "/polls/" + poll.id + "/close");
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  let reads = 0;
  page.on("request", (req) => {
    if (req.url().endsWith("/api/polls/" + poll.id)) reads++;
  });
  // Wait beyond the disconnected fallback interval.
  await page.waitForTimeout(5500);
  expect(reads).toBe(0);
});

test("a nonexistent poll cannot open a stream", async ({ request }) => {
  const result = await request.get(
    "/api/polls/" + randomUUID().replaceAll("-", "") + "/events",
    { timeout: 3500 },
  );
  expect(result.status()).toBe(404);
});
