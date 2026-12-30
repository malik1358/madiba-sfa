import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app/lib/appLanguage.js", import.meta.url), "utf8")
  .replace(/^"use client";/, "")
  .replace(/import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];\s*/g, "")
  .replace(/export (function|const)/g, "$1")
  .replace(/return \(\s*<AppLanguageContext[\s\S]*?\n {2}\);/, "return value;");

/** Runs the provider the way React hydrates it: server snapshot first, then the stored one. */
function hydrateProvider(stored) {
  const storage = new Map(stored ? [["madiba-language", stored]] : []);
  const element = () => ({ setAttribute() {}, classList: { add() {} } });
  const document = { documentElement: element(), body: {} };
  let hydrating = true;
  const effects = [];
  const context = vm.createContext({
    document,
    window: {
      localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
      dispatchEvent() {},
    },
    CustomEvent: class {},
    getSupabaseClient: () => null,
    createContext: () => null,
    useContext: () => null,
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
    useEffect: (effect) => effects.push(effect),
    useSyncExternalStore: (_subscribe, client, server) => (hydrating ? server() : client()),
  });
  vm.runInContext(source, context);
  const render = () => {
    const value = context.AppLanguageProvider({ children: null });
    effects.splice(0).forEach((effect) => effect());
    return value;
  };
  render();
  hydrating = false;
  return { value: render(), render, storage, document };
}

test("a saved Arabic choice survives a page load", () => {
  const page = hydrateProvider("ar");
  assert.equal(page.storage.get("madiba-language"), "ar");
  assert.equal(page.value.language, "ar");
  assert.equal(page.document.documentElement.dir, "rtl");
});

test("English stays the default and choosing a language stores it", async () => {
  const page = hydrateProvider("");
  assert.equal(page.value.language, "en");
  await page.value.setLanguage("ar");
  assert.equal(page.storage.get("madiba-language"), "ar");
  assert.equal(page.render().language, "ar");
  await page.value.setLanguage("en");
  assert.equal(page.storage.get("madiba-language"), "en");
});
