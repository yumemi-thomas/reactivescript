// The Kobalte app: upstream @kobalte/core 2.1.0 (dialog, select, tabs, switch, text-field) through rx-types/ (reviewed,
// rx-declare drafts with the handler and provider decisions made by hand) or MO-8l's drafts (generated); the app's own
// team.js through team.d.rx or its types-only draft.
export default {
  title: "Kobalte (upstream @kobalte/core 2.1.0)",
  library: "kobalte",
  entries: ["main.rx"],
  spa: true,
  boundaries: { "@kobalte/core/tabs": "js-package", "@kobalte/core/dialog": "js-package", "@kobalte/core/select": "js-package", "@kobalte/core/switch": "js-package", "@kobalte/core/text-field": "js-package", "./team.js": "js-local" },
  async drive(h) {
    const base = await h.serve();
    const page = await h.open(base);
    const t = sel => h.text(page, sel);
    const dialog = page.locator("[role=dialog]");
    const who = async () => (await page.locator(".who").allTextContents()).join(", ");
    const val = sel => page.inputValue(sel).catch(() => "?");
    h.check("mount: the members tab lists the team", await h.until(async () => (await who()) === "Ann — Admin, Bo — Editor"), await t("body"));
    await page.locator(".edit").nth(1).click();
    h.check("dialog: edit opens a dialog with the member's draft", await h.until(async () => (await dialog.count()) === 1 && (await val(".name")) === "Bo" && (await t(".role-value")) === "Editor"), await t("body"));
    await page.fill(".name", "Bob");
    await page.click(".role");
    await page.locator("[role=option]", { hasText: "Viewer" }).click();
    h.check("select: picking a role shows it", await h.until(async () => (await t(".role-value")) === "Viewer"), await t(".role-value"));
    await page.click(".save");
    h.check("save: the dialog closes and the list shows the saved member", await h.until(async () => (await dialog.count()) === 0 && (await who()) === "Ann — Admin, Bob — Viewer"), await t("body"));
    const saved = await page.evaluate(() => JSON.stringify(globalThis.__team.saves.at(-1)));
    h.check("save: the server got the draft and the role's id", saved === JSON.stringify({ id: 2, patch: { name: "Bob", role: "viewer" } }), saved);
    await page.locator(".edit").nth(0).click();
    h.check("identity: another member's dialog starts from that member", await h.until(async () => (await val(".name")) === "Ann" && (await t(".role-value")) === "Admin"), await val(".name") + " " + await t(".role-value"));
    await page.fill(".name", "");
    await page.click(".save");
    h.check("refusal: the server's refusal shows in the open dialog", await h.until(async () => /needs a name/.test(await t(".error")) && (await dialog.count()) === 1), await t("body"));
    await page.click(".cancel");
    h.check("cancel: the close button closes the dialog", await h.until(async () => (await dialog.count()) === 0), await dialog.count());
    await page.locator(".edit").nth(0).click();
    h.check("cancel: reopening after a cancel starts from the server's value, no stale error", await h.until(async () => (await val(".name")) === "Ann") && (await page.locator(".error").count()) === 0, await t("body"));
    await page.keyboard.press("Escape");
    h.check("escape: Escape closes the dialog", await h.until(async () => (await dialog.count()) === 0), await dialog.count());
    await page.click(".tab-settings");
    h.check("tabs: the settings tab shows the setting", await h.until(async () => (await t(".notify-state")) === "on" && (await page.locator(".notify-input").isChecked().catch(() => null)) === true), await t("body"));
    await page.click("text=Email me about changes");
    h.check("switch: toggling saves the setting and shows it", await h.until(async () => (await t(".notify-state")) === "off" && (await page.evaluate(() => globalThis.__team.settings.notify)) === false && (await page.locator(".notify-input").isChecked().catch(() => null)) === false), await t("body"));
    await page.evaluate(() => { globalThis.__team.failSettings = true; });
    await page.click("text=Email me about changes");
    h.check("switch: a refused save reverts the switch and says why", await h.until(async () => /not saved/.test(await t(".note")) && (await t(".notify-state")) === "off" && (await page.locator(".notify-input").isChecked().catch(() => null)) === false), await t("body"));
    await page.click(".tab-members");
    h.check("tabs: back on members, the list is still there", await h.until(async () => (await who()) === "Ann — Admin, Bob — Viewer"), await t("body"));
    await page.click(".goto-settings");
    h.check("tabs: the nav button switches the tab (controlled tabs)", await h.until(async () => (await page.locator(".notify-state").isVisible().catch(() => false)) && !(await page.locator(".members").isVisible().catch(() => false))), await t("body"));
  },
};
