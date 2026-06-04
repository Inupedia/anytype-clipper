import assert from "node:assert/strict";
import test from "node:test";

import { normalizeMessagePlaceholders } from "../i18n.js";

test("normalizeMessagePlaceholders maps Chrome-style tokens to positional slots", () => {
  const message = normalizeMessagePlaceholders("$COUNT$ chars from $NAME$", {
    count: { content: "$1" },
    name: { content: "$2" }
  });
  assert.equal(message, "$1 chars from $2");
});

test("normalizeMessagePlaceholders leaves plain messages unchanged", () => {
  assert.equal(normalizeMessagePlaceholders("Hello", null), "Hello");
});
