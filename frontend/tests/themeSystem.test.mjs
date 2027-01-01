import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../src/components/layout/AppShell.jsx", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../src/index.css", import.meta.url), "utf8");

const appearance = fs.readFileSync(new URL("../src/appearance.css", import.meta.url), "utf8");
assert.match(html, /localStorage\.getItem\(['"]color-mode['"]\)/);
assert.match(html, /prefers-color-scheme: dark/);
assert.match(app, /useColorMode\(\)/);
assert.match(appearance, /html\.dark\s*\{\s*color-scheme: dark/);
assert.match(css, /--surface-page:\s*#fff/i, "formal pages must use a white surface");
assert.match(css, /--text-primary:\s*#111/i, "formal pages must use black text");
assert.match(css, /--shadow-card:\s*none/i, "formal pages must not use card shadows");
assert.match(css, /--radius-control:\s*6px\s*;/i, "controls use the shared compact radius");
assert.match(css, /--radius-card:\s*var\(--radius-control\)/i, "cards use the shared compact radius");
assert.match(css, /--radius-dialog:\s*var\(--radius-control\)/i, "dialogs use the shared compact radius");

console.log("plain service theme checks passed");
