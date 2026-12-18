import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONSENT_KEY,
  TRANSLATION_LIMIT,
  TRANSLATION_SIZE,
  directionLabel,
  gateCopy,
  grantConsent,
  hasConsent,
  normalizeConsent,
  readConsent,
} from "../public/translation-consent.js";
import { cachedDirections, MODEL_SIZE } from "../translate.js";
import { mockTranslate } from "../mock-ai.js";

function memoryStorage(initial) {
  const data = new Map(initial ? [[CONSENT_KEY, initial]] : []);
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
  };
}

test("语言包确认按方向分别记录，损坏或未知数据不会误判为已确认", () => {
  const storage = memoryStorage();
  assert.deepEqual(readConsent(storage), { "en-zh": false, "zh-en": false });
  assert.equal(hasConsent(storage, "en-zh"), false);

  grantConsent(storage, "en-zh");
  assert.equal(hasConsent(storage, "en-zh"), true);
  assert.equal(hasConsent(storage, "zh-en"), false);

  grantConsent(storage, "zh-en");
  assert.deepEqual(readConsent(storage), { "en-zh": true, "zh-en": true });

  assert.deepEqual(
    normalizeConsent({ "en-zh": "yes", "zh-en": 1 }),
    { "en-zh": false, "zh-en": false },
  );
  const broken = memoryStorage("{oops");
  assert.deepEqual(readConsent(broken), { "en-zh": false, "zh-en": false });
  assert.equal(hasConsent(storage, "zh-fr"), false);
});

test("首次使用前说明约 253 MB 体积与作用范围，确认后才开始", () => {
  assert.equal(directionLabel("en-zh"), "英译中");
  assert.equal(directionLabel("zh-en"), "中译英");
  assert.equal(TRANSLATION_SIZE, "253 MB");
  assert.equal(MODEL_SIZE, "253 MB");
  assert.equal(TRANSLATION_LIMIT, 8192);

  const cold = gateCopy("en-zh", { ready: false, chars: 42 });
  assert.match(cold.title, /首次使用/);
  assert.match(cold.size, /253 MB/);
  assert.match(cold.size, /下载/);
  assert.match(cold.scope, /42 字/);
  assert.match(cold.scope, /只翻译你划选的这段文字/);
  assert.match(cold.scope, /不发送到外部服务/);
  assert.match(cold.scope, /不会写入 AI 记录/);
  assert.equal(cold.primary, "下载并翻译");
  assert.equal(cold.secondary, "暂不翻译");

  const warm = gateCopy("zh-en", { ready: true, chars: 8 });
  assert.match(warm.title, /启用本机中译英/);
  assert.match(warm.size, /已缓存/);
  assert.match(warm.size, /253 MB/);
  assert.equal(warm.primary, "开始翻译");

  assert.deepEqual(
    Object.keys(cachedDirections()).sort(),
    ["en-zh", "zh-en"],
  );
});

test("模拟翻译只用于测试环境，失败时明确报错且不回显原文", () => {
  const zh = mockTranslate({ direction: "en-zh", quote: "The library." });
  assert.equal(zh.mock, true);
  assert.match(zh.translation, /模拟译文/);
  assert(!zh.translation.includes("The library."));

  const en = mockTranslate({ direction: "zh-en", quote: "雨夜读信。" });
  assert.match(en.translation, /mock/);
  assert(!en.translation.includes("雨夜读信"));

  assert.throws(
    () => mockTranslate({ direction: "jp-zh", quote: "x" }),
    /英译中/,
  );
  assert.throws(() => mockTranslate({ direction: "en-zh", quote: " " }), /字符/);
  assert.throws(
    () => mockTranslate({ direction: "en-zh", quote: "x" }, true),
    /模拟翻译失败/,
  );
});
