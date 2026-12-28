// 「沒興趣」的規則測試：node --test tests/test_hidden.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../docs/app.js", import.meta.url), "utf8");
const TODAY = "2027-01-10";

// 載入 app.js 但不啟動畫面：fetch 永遠不回應，main() 就停在讀資料
function load(storage = new Map()) {
  const context = vm.createContext({
    window: { matchMedia: () => ({ matches: false }) },
    document: { querySelector: () => ({}) },
    fetch: () => new Promise(() => {}),
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    location: { hash: "", origin: "https://example.test", pathname: "/", search: "" },
    history: { replaceState() {} },
    TextEncoder, TextDecoder, btoa, atob,
  });
  vm.runInContext(
    source + ";globalThis.app = { state, matches, hideKey, hideEvent, unhideEvent, toggleMark, refreshHidden, loadHidden, hiddenCount, syncLink, syncMarks, importSyncHash, importHidden };",
    context
  );
  context.app.state.today = TODAY;
  return { ...context.app, context, storage };
}

const event = (id, title, day, extra = {}) => ({
  id, title, start: `${day}T10:00:00+08:00`, end: `${extra.endDay || day}T12:00:00+08:00`,
  venue: "文化中心", category: "展覽", fee: "免費", sources: ["khcc"], aliases: [], ...extra,
});
const visible = (app) => app.state.events.filter(app.matches).map((e) => e.id);

let app;
beforeEach(() => {
  app = load();
  app.state.events = [
    event("a1", "連演三天", "2027-01-11"),
    event("a2", "連演三天", "2027-01-12"),
    event("b", "跨日市集", "2027-01-11", { endDay: "2027-01-15" }),
    event("c1", "1/17（日）14:30 特展專家導覽", "2027-01-17"),
    event("c2", "2/10（三）10:00 特展專家導覽", "2027-02-10"),
    event("d", "連演三天", "2027-01-11", { venue: "別的場地" }),
  ];
});

test("比對時略過標題開頭的日期時間", () => {
  const key = (title) => app.hideKey({ title, venue: "" });
  for (const t of ["1/17（日）14:30 導覽", "12/24 導覽", "1月｜導覽", "2027/1/5(二) 導覽", "1月5日 導覽", "11/20 導覽"]) assert.equal(key(t), "導覽|", t);
  for (const t of ["2027 跨年晚會", "100/10 特展", "24小時接力", "12/24", "春季講座 1/17"]) assert.equal(key(t), `${t}|`, t);
});

test("每天一筆、跨日一筆、只差日期的活動都整組隱藏，不同場地不受影響", () => {
  for (const i of [0, 2, 3]) app.hideEvent(app.state.events[i]);
  assert.deepEqual(visible(app), ["d"]);
  assert.equal(app.hiddenCount(), 3);
  app.state.hiddenOnly = true;
  assert.deepEqual(visible(app), ["a1", "a2", "b", "c1", "c2"]);
});

test("重新載入後仍隱藏，新場次、改名與換主 ID 也認得", () => {
  app.hideEvent(app.state.events[0]);
  const next = load(app.storage);
  next.state.events = [
    event("a3", "連演三天", "2027-01-20"),
    event("a1", "連演三天（加場）", "2027-01-11"),
    event("x", "合併後的名稱", "2027-01-12", { aliases: ["a2"] }),
    event("y", "別的活動", "2027-01-12"),
  ];
  next.state.hidden = next.loadHidden();
  next.refreshHidden();
  assert.deepEqual(visible(next), ["y"]);
});

test("復原會還原標記；恢復顯示或重新標記會取消隱藏", () => {
  const e = app.state.events[1];
  app.state.marks = { a2: "going" };
  const undo = app.hideEvent(app.state.events[0]);
  assert.equal(app.state.marks.a2, undefined);
  undo();
  assert.equal(app.state.marks.a2, "going");
  assert.equal(visible(app).length, 6);
  app.hideEvent(e);
  app.unhideEvent(e);
  assert.equal(visible(app).length, 6);
  app.hideEvent(e);
  app.toggleMark(e, "want");
  assert.equal(app.state.marks.a2, "want");
  assert.equal(visible(app).length, 6);
});

test("最後一天過後就清掉紀錄，當天仍保留", () => {
  app.state.events = [];
  app.state.hidden = [{ keys: ["舊"], ids: [], until: "2027-01-09" }, { keys: ["近"], ids: [], until: TODAY }];
  app.refreshHidden();
  assert.deepEqual([...app.state.hidden].map((i) => i.keys[0]), ["近"]);
});

test("同步連結帶到另一台裝置；連結裡標記過的會取消隱藏", () => {
  app.hideEvent(app.state.events[0]);
  app.toggleMark(app.state.events[2], "want");
  const other = load();
  other.state.events = app.state.events;
  other.hideEvent(other.state.events[2]);
  other.context.location.hash = new URL(app.syncLink()).hash;
  const imported = other.importSyncHash();
  assert.equal(imported.count, 2);
  other.syncMarks(other.state.events, imported.marks);
  other.importHidden(imported);
  assert.deepEqual(visible(other), ["b", "c1", "c2", "d"]);
  assert.equal(other.state.marks.b, "want");
});

test("存檔壞掉時當作沒有隱藏", () => {
  for (const bad of ["{", "null", "[]", '{"version":1,"items":[null,{}]}']) {
    app.storage.set("eventradar.hidden", bad);
    assert.equal(app.loadHidden().length, 0);
  }
});
