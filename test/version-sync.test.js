// Keeps versioning in step: package.json, package-lock.json and the newest CHANGELOG heading must agree.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("package.json, package-lock.json and CHANGELOG.md carry the same version", () => {
  const v = JSON.parse(read("package.json")).version;
  assert.equal(JSON.parse(read("package-lock.json")).version, v, "package-lock.json version");
  assert.equal((read("CHANGELOG.md").match(/^## (\d+\.\d+\.\d+)/m) || [])[1], v, "newest CHANGELOG heading");
});
