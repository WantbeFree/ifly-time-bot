import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocatePackageHours,
  calculateCost,
  calculatePackageSavings,
  validateHourRange,
  type BotRequest
} from "../lib/server/ifly.ts";

function row(overrides: Partial<BotRequest>): BotRequest {
  return {
    id: "r",
    chat_id: -1,
    thread_id: 3,
    user_id: 1,
    username: null,
    first_name: null,
    last_name: null,
    min_hours: 1,
    max_hours: 1,
    target_date: "2026-01-01",
    expires_on: null,
    needs_helmet: false,
    total_cost_byn: 0,
    split_token: null,
    discussion_link: null,
    status: "pending",
    created_at: "",
    updated_at: "",
    ...overrides
  };
}

test("calculateCost: базовый тариф 1050 BYN/ч", () => {
  assert.equal(calculateCost(2, false), 2100);
});

test("calculateCost: шлем добавляет 50 BYN/ч", () => {
  assert.equal(calculateCost(2, true), 2200);
  assert.equal(calculateCost(1.5, true), 1650);
});

test("calculatePackageSavings: 150 BYN/ч против стандартного тарифа", () => {
  assert.equal(calculatePackageSavings(4), 600);
  assert.equal(calculatePackageSavings(0), 0);
});

test("validateHourRange: округляет до получаса", () => {
  assert.deepEqual(validateHourRange(1.2, 2.3), { minHours: 1, maxHours: 2.5 });
});

test("validateHourRange: минимум больше максимума — ошибка", () => {
  assert.throws(() => validateHourRange(3, 2));
});

test("validateHourRange: вне диапазона 1–10 — ошибка", () => {
  assert.throws(() => validateHourRange(0.4, 2));
  assert.throws(() => validateHourRange(2, 11));
  assert.throws(() => validateHourRange("abc", 2));
});

test("allocatePackageHours: добирает до 10 часов в порядке очереди", () => {
  const rows = [
    row({ id: "a", user_id: 1, min_hours: 1, max_hours: 2.5 }),
    row({ id: "b", user_id: 2, min_hours: 2, max_hours: 4 }),
    row({ id: "c", user_id: 3, min_hours: 3, max_hours: 5 })
  ];

  const allocated = allocatePackageHours(rows);
  const total = allocated.reduce((sum, item) => sum + Number(item.max_hours), 0);

  assert.equal(total, 10);
  assert.deepEqual(
    allocated.map((item) => Number(item.max_hours)),
    [2.5, 4, 3.5]
  );
  for (const item of allocated) {
    assert.equal(item.min_hours, item.max_hours);
    assert.equal(item.total_cost_byn, calculateCost(Number(item.max_hours), item.needs_helmet));
  }
});

test("allocatePackageHours: если сумма минимумов больше 10, не добирает сверху", () => {
  const rows = [
    row({ id: "a", user_id: 1, min_hours: 6, max_hours: 8 }),
    row({ id: "b", user_id: 2, min_hours: 5, max_hours: 6 })
  ];

  const allocated = allocatePackageHours(rows);
  assert.deepEqual(
    allocated.map((item) => Number(item.max_hours)),
    [6, 5]
  );
});

test("allocatePackageHours: учитывает шлем в стоимости", () => {
  const rows = [row({ id: "a", user_id: 1, min_hours: 10, max_hours: 10, needs_helmet: true })];
  const allocated = allocatePackageHours(rows);
  assert.equal(allocated[0].total_cost_byn, 11000);
});
