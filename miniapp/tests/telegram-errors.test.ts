import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TelegramApiError,
  isCustomEmojiRejectedError,
  isMessageUnchangedError,
  isTransientTelegramError,
  memberHasChatAccess
} from "../lib/server/ifly.ts";

test("isTransientTelegramError: 429 и 5xx — временные", () => {
  assert.equal(isTransientTelegramError(new TelegramApiError("Too Many Requests", 429)), true);
  assert.equal(isTransientTelegramError(new TelegramApiError("Bad Gateway", 502)), true);
  assert.equal(isTransientTelegramError(new TelegramApiError("Internal", 500)), true);
});

test("isTransientTelegramError: вердикты 400/403 — постоянные", () => {
  assert.equal(isTransientTelegramError(new TelegramApiError("Bad Request: chat not found", 400)), false);
  assert.equal(isTransientTelegramError(new TelegramApiError("Forbidden: bot was kicked", 403)), false);
  assert.equal(isTransientTelegramError(new TelegramApiError("Unauthorized", 401)), false);
});

test("isTransientTelegramError: таймауты и сетевые сбои — временные", () => {
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  assert.equal(isTransientTelegramError(timeout), true);
  assert.equal(isTransientTelegramError(new TypeError("fetch failed")), true);
});

test("memberHasChatAccess: участники группы проходят", () => {
  assert.equal(memberHasChatAccess({ status: "creator" }), true);
  assert.equal(memberHasChatAccess({ status: "administrator" }), true);
  assert.equal(memberHasChatAccess({ status: "member" }), true);
  assert.equal(memberHasChatAccess({ status: "restricted", is_member: true }), true);
});

test("memberHasChatAccess: покинувшие и исключённые не проходят", () => {
  assert.equal(memberHasChatAccess({ status: "left" }), false);
  assert.equal(memberHasChatAccess({ status: "kicked" }), false);
  assert.equal(memberHasChatAccess({ status: "restricted", is_member: false }), false);
});

test("isMessageUnchangedError: ловит 'message is not modified'", () => {
  assert.equal(isMessageUnchangedError(new Error("Bad Request: message is not modified")), true);
  assert.equal(isMessageUnchangedError(new Error("Bad Request: message to edit not found")), false);
  assert.equal(isMessageUnchangedError("not an error"), false);
});

test("isCustomEmojiRejectedError: только ошибки про эмодзи/entities", () => {
  assert.equal(isCustomEmojiRejectedError(new Error("Bad Request: invalid custom_emoji_id")), true);
  assert.equal(isCustomEmojiRejectedError(new Error("Bad Request: can't parse entities")), true);
  // Безнадёжные ошибки не должны уводить в повторную попытку.
  assert.equal(isCustomEmojiRejectedError(new Error("Bad Request: message to edit not found")), false);
  assert.equal(isCustomEmojiRejectedError(new Error("Forbidden: bot is not a member")), false);
});
