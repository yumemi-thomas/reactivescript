import assert from "node:assert/strict";

export async function buttons(page) {
  assert.equal(await page.locator("a#as-link").getAttribute("href"), "#target");
  const got = await page.locator("#buttons > *").evaluateAll(nodes => nodes.map(node =>
    [node.id, node.localName, ...["type", "role", "tabindex", "disabled", "aria-disabled", "data-disabled"].map(k => node.getAttribute(k))]));
  assert.deepEqual(got, [
    ["default", "button", "button", null, null, null, null, null],
    ["div", "div", null, "button", "0", null, null, null],
    ["submit", "input", "submit", null, null, null, null, null],
    ["text", "input", "text", "button", "0", null, null, null],
    ["link", "a", null, null, null, null, null, null],
    ["anchor", "a", null, "button", "0", null, null, null],
    ["disabled", "button", "button", null, null, "", null, ""],
    ["disabled-input", "input", "button", null, null, "", null, ""],
    ["disabled-div", "div", null, "button", null, null, "true", ""],
    ["custom", "span", null, "menuitem", "-1", null, null, null],
  ]);
  assert.equal(await page.locator("#custom").getAttribute("class"), "menu");
  assert.equal(await page.locator("#default").innerText(), "Button");
}

export async function toggles(page) {
  const dynamic = page.locator("#dynamic-toggle b");
  assert.equal(await dynamic.textContent(), "Pin");
  await dynamic.click();
  assert.equal(await dynamic.textContent(), "Pinned");
  const pressed = async (id, selected) => {
    const el = page.locator("#" + id);
    assert.equal(await el.getAttribute("aria-pressed"), String(selected), id);
    assert.equal(await el.getAttribute("data-pressed"), selected ? "" : null, id);
  };
  const events = page.locator("#events");
  await pressed("toggle", true);
  await page.click("#toggle");
  await pressed("toggle", false);
  assert.equal(await events.textContent(), "click,off");
  await page.press("#toggle", "Space");
  await pressed("toggle", true);
  assert.equal(await events.textContent(), "click,off,click,on");
  await page.click("#fixed");
  await pressed("fixed", true);
  assert.equal(await events.textContent(), "click,off,click,on,no");
  await pressed("controlled", false);
  await page.click("#controlled");
  await pressed("controlled", true);
  await page.click("#flip");
  await pressed("controlled", false);
  await page.click("#disable");
  assert.ok(await page.locator("#controlled").isDisabled());
  await page.locator("#off").evaluate(el => el.click());
  await pressed("off", false);
}

export async function disclosures(page) {
  const panel = page.locator("#panel");
  const trigger = panel.locator("button");
  const body = page.locator("#panel-content");
  const change = page.locator("#change");
  assert.equal(await body.count(), 0);
  assert.equal(await trigger.getAttribute("aria-controls"), null);
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  assert.equal(await panel.getAttribute("data-closed"), "");
  await trigger.click();
  await body.waitFor();
  assert.equal(await body.textContent(), "Details");
  assert.equal(await trigger.getAttribute("aria-controls"), "panel-content");
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  for (const el of [panel, trigger, body]) {
    assert.equal(await el.getAttribute("data-expanded"), "");
    assert.equal(await el.getAttribute("data-closed"), null);
  }
  assert.equal(await change.innerText(), "opened");
  await page.waitForFunction(() => {
    const style = document.querySelector("#panel-content").style;
    return style.getPropertyValue("--kb-collapsible-content-height") === "50px"
      && style.getPropertyValue("--kb-collapsible-content-width") === "80px";
  });
  await trigger.press("Enter");
  await body.waitFor({ state: "detached" });
  assert.equal(await change.innerText(), "closed");
  await page.click("#constant button");
  assert.equal(await change.innerText(), "requested close");
  assert.equal(await page.locator("#constant button").getAttribute("aria-controls"), "details");
  assert.equal(await page.locator("#details").textContent(), "Fixed");
  assert.ok(await page.locator("#locked button").isDisabled());
  assert.equal(await page.locator("#locked-content").count(), 0);
  assert.equal(await page.locator("#mounted aside").getAttribute("data-closed"), "");
  assert.equal(await page.locator("#mounted button").getAttribute("aria-controls"), null);
  const managed = page.locator("#managed button");
  await managed.click();
  assert.equal(await managed.getAttribute("aria-controls"), "managed-details");
  await page.click("#unregister");
  assert.equal(await managed.getAttribute("aria-controls"), null);
  await page.click("#unregister");
  assert.equal(await managed.getAttribute("aria-controls"), "managed-details");
}

export async function ranges(page) {
  const link = page.locator("#external");
  const pseudo = page.locator("#pseudo");
  assert.equal(await link.getAttribute("href"), "https://kobalte.dev");
  assert.equal(await link.getAttribute("rel"), "noreferrer");
  assert.equal(await pseudo.getAttribute("role"), "link");
  assert.equal(await pseudo.getAttribute("tabindex"), "0");
  assert.equal(await page.locator("hr#divider").getAttribute("data-orientation"), "horizontal");
  const divider = page.locator("div#divider2");
  assert.equal(await divider.getAttribute("role"), "separator");
  assert.equal(await divider.getAttribute("aria-orientation"), "vertical");
  const meter = page.locator("#gauge");
  const progress = page.locator("#status");
  const width = (el, kind) => el.locator(".fill").evaluate((node, key) => node.style.getPropertyValue("--kb-" + key + "-fill-width"), kind);
  assert.equal(await meter.getAttribute("aria-labelledby"), "gauge-label");
  assert.equal(await meter.locator(".text").textContent(), "25%");
  assert.equal(await width(meter, "meter"), "25%");
  assert.equal(await meter.locator(".fill").evaluate(el => el.style.height), "3px");
  await page.click("#label");
  assert.equal(await meter.getAttribute("aria-labelledby"), null);
  await page.click("#label");
  assert.equal(await meter.getAttribute("aria-labelledby"), "gauge-label");
  assert.equal(await progress.getAttribute("aria-labelledby"), "status-label");
  assert.equal(await progress.locator(".text").textContent(), "20 of 50");
  assert.equal(await width(progress, "meter"), "25%");
  assert.equal(await width(progress, "progress"), "25%");
  assert.equal(await progress.locator('[data-progress="loading"]').count(), 4);
  await page.click("#increment");
  assert.equal(await meter.getAttribute("aria-valuenow"), "50");
  assert.equal(await meter.locator(".text").textContent(), "100%");
  assert.equal(await progress.getAttribute("aria-valuetext"), "50 of 50");
  assert.equal(await width(progress, "progress"), "100%");
  assert.equal(await progress.locator('[data-progress="complete"]').count(), 4);
  const ui = page.locator("#status-ui");
  assert.equal(await ui.locator('p[role="alert"]').innerText(), "Important");
  assert.equal(await ui.locator('[role="status"]').getAttribute("aria-label"), "Online");
  assert.equal(await ui.locator('[role="separator"]').getAttribute("data-inset"), "context");
  assert.equal(await ui.locator('nav[aria-label="Navigation"] [aria-hidden]').count(), 2);
  assert.deepEqual(await ui.locator('nav [aria-hidden]').allTextContents(), [">", "custom"]);
  assert.equal(await ui.locator('a[aria-current="page"]').getAttribute("href"), null);
  const skeleton = ui.locator('[id^="skeleton-"]');
  assert.equal(await skeleton.getAttribute("data-visible"), null);
  assert.deepEqual(await skeleton.evaluate(el => [el.style.width, el.style.height, el.style.borderRadius]), ["30px", "30px", "9999px"]);
  await page.click("#loading");
  assert.ok(await skeleton.evaluate(el => el.hasAttribute("data-visible") && el.hasAttribute("data-animate")));
  assert.equal(await progress.getAttribute("aria-valuenow"), null);
  assert.equal(await progress.getAttribute("aria-valuetext"), null);
  assert.equal(await progress.locator(".text").textContent(), "");
  assert.equal(await width(progress, "progress"), "");
  assert.equal(await progress.locator("[data-indeterminate]").count(), 4);
  assert.equal(await link.getAttribute("href"), null);
  assert.equal(await link.getAttribute("aria-disabled"), "true");
  assert.equal(await pseudo.getAttribute("tabindex"), null);
  assert.equal(await divider.getAttribute("aria-orientation"), null);
  await page.click("#loading");
  assert.equal(await link.getAttribute("href"), "https://kobalte.dev");
  assert.equal(await progress.getAttribute("aria-valuenow"), "50");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "language", { configurable: true, value: "de-DE" });
    window.dispatchEvent(new Event("languagechange"));
  });
  assert.equal(await meter.locator(".text").textContent(), "100\u00a0%");
  assert.equal(await page.locator("#rate-input").inputValue(), "10\u00a0%");
  await page.evaluate(() => {
    delete navigator.language;
    window.dispatchEvent(new Event("languagechange"));
  });
  assert.equal(await page.locator("#rate-input").inputValue(), "10%");
}
