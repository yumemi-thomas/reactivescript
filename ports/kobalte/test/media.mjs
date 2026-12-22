import assert from "node:assert/strict";

export async function images(page) {
  // The browser performs the real preload and decode. Keep one response in
  // flight so that a successful replacement can arrive before the old error.
  const pending = [];
  await page.route("https://images.test/**", async route => {
    const url = route.request().url();
    if (url.endsWith("/pending")) await new Promise(resolve => pending.push(resolve));
    await route.fulfill({
      status: 200, contentType: "image/svg+xml", headers: { "Access-Control-Allow-Origin": "*" },
      body: url.endsWith("/dot")
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="5" fill="blue"/></svg>'
        : "invalid image",
    });
  });
  const release = async () => {
    const response = page.waitForResponse("https://images.test/pending");
    pending.shift()();
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const events = page.locator("#image-events");
  const fallback = page.locator("span#profile i");
  const img = page.locator("#profile img");
  assert.equal(await events.textContent(), "error");
  assert.equal(await fallback.textContent(), "Guest");
  assert.equal(await page.locator("#deferred-fallback b").count(), 0);
  await page.locator("#delay").click();
  assert.equal(await page.locator("figure#deferred-fallback b").textContent(), "Waiting");
  await page.locator("#start").click();
  await page.waitForFunction(() => document.querySelector("#image-events").textContent === "error,loading");
  assert.equal(await fallback.count(), 1);
  await page.locator("#finish").click();
  assert.equal(await img.getAttribute("alt"), "A blue dot");
  assert.equal(await img.getAttribute("crossorigin"), "anonymous");
  assert.equal(await img.getAttribute("referrerpolicy"), "no-referrer");
  await img.evaluate(el => el.decode());
  assert.equal(await img.evaluate(el => el.naturalWidth), 10);
  assert.equal(await fallback.count(), 0);
  await release();
  assert.equal(await events.textContent(), "error,loading,loaded");
  assert.equal(await img.count(), 1);
  await page.locator("#broken").click();
  await page.waitForFunction(() => document.querySelector("#image-events").textContent.endsWith(",loading,error"));
  assert.equal(await img.count(), 0);
  assert.equal(await fallback.textContent(), "Guest");
  await page.locator("#start").click();
  await page.locator("#cancel").click();
  await release();
  assert.equal(await events.textContent(), "error,loading,loaded,loading,error,loading");
}

export async function dashboard(page) {
  const card = page.locator("article#traffic");
  const stat = page.locator("#stats");
  const direction = page.locator("#direction");
  const group = card.locator("small").first();
  assert.equal(await group.textContent(), "de-DE");
  assert.equal(await group.getAttribute("dir"), "ltr");
  assert.equal(await card.getAttribute("aria-labelledby"), "daily");
  assert.equal(await card.getAttribute("aria-describedby"), "traffic-description");
  assert.equal(await stat.getAttribute("aria-labelledby"), "stats-label");
  assert.equal(await stat.getAttribute("aria-describedby"), "stats-description");
  assert.equal(await card.locator("h4").getAttribute("id"), "daily");
  assert.equal(await card.locator("#visitors").textContent(), "12.345,5");
  assert.equal(await card.locator("#estimate").textContent(), "12,345.5");
  assert.equal(await card.locator("#uptime").textContent(), "25\u00a0%");
  assert.equal(await stat.locator("[data-direction=decrease] span").last().textContent(), "down 12,5\u00a0%");
  await card.locator("button").click();
  assert.equal(await card.getAttribute("aria-labelledby"), "weekly");
  await page.locator("#stats-hide").click();
  assert.equal(await card.getAttribute("aria-labelledby"), null);
  assert.equal(await card.getAttribute("aria-describedby"), null);
  assert.equal(await stat.getAttribute("aria-describedby"), null);
  await page.locator("#stats-hide").click();
  assert.equal(await card.getAttribute("aria-labelledby"), "weekly");
  assert.equal(await stat.getAttribute("aria-describedby"), "stats-description");
  await page.locator("#arabic").click();
  assert.equal(await group.getAttribute("dir"), "rtl");
  assert.equal(await card.locator("small").last().getAttribute("dir"), "ltr");
  assert.equal(await card.locator("#estimate").textContent(), "12,345.5");
  assert.equal(await stat.locator("[data-direction=noChange] span").last().textContent(), "steady");
  await direction.getByText("A").press("ArrowLeft");
  assert.equal(await direction.locator("[aria-selected=true]").textContent(), "B");
  await page.locator("#english").click();
  assert.equal(await group.getAttribute("dir"), "ltr");
  await direction.getByText("B").press("ArrowLeft");
  assert.equal(await direction.locator("[aria-selected=true]").textContent(), "A");
  assert.equal(await stat.locator("[data-direction=increase] span").last().textContent(), "up 25%");
  assert.equal(await card.locator("#uptime").textContent(), "25%");
}
