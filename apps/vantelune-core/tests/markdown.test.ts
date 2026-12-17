// (f) Safe Markdown rendering.
// The renderer lives in public/app.js inside a browser IIFE, so it cannot
// be imported in Node. This test extracts the REAL function source
// (escapeHtml, renderInline, renderMarkdown) verbatim from public/app.js
// and re-hosts it with a stub document that records every innerHTML
// assignment. The security property under test is exactly what the
// browser would parse: the HTML string handed to innerHTML must never
// contain unescaped attacker markup.
//
// If the renderer source in public/app.js changes shape, the extraction
// below fails loudly instead of silently testing stale code.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_JS = readFileSync(join(HERE, "..", "public", "app.js"), "utf8");

function extractFunction(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `function ${name} not found in public/app.js`);
  // Find the matching closing brace by brace counting.
  let depth = 0;
  let i = src.indexOf("{", start);
  const bodyStart = i;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}; body starts at ${bodyStart}`);
}

/** Re-host the real renderer functions with a stub document. */
function loadRenderer(): {
  renderMarkdown: (container: StubElement, markdown: string) => void;
  assignedHtml: string[];
} {
  const assignedHtml: string[] = [];

  class StubElement {
    tagName: string;
    children: StubElement[] = [];
    textContent = "";
    #html = "";
    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }
    set innerHTML(v: string) {
      this.#html = v;
      assignedHtml.push(v);
    }
    get innerHTML(): string {
      return this.#html;
    }
    appendChild(child: StubElement): StubElement {
      this.children.push(child);
      return child;
    }
    setAttribute(): void {}
    get firstChild(): StubElement | null {
      return this.children[0] ?? null;
    }
  }

  const sandbox: Record<string, unknown> = {
    document: { createElement: (tag: string) => new StubElement(tag) },
  };
  vm.createContext(sandbox);
  const code =
    extractFunction(APP_JS, "escapeHtml") +
    "\n" +
    extractFunction(APP_JS, "renderInline") +
    "\n" +
    extractFunction(APP_JS, "renderMarkdown") +
    "\nthis.__renderMarkdown = renderMarkdown;";
  vm.runInContext(code, sandbox);
  const renderMarkdown = sandbox.__renderMarkdown as (
    container: StubElement,
    markdown: string,
  ) => void;
  return { renderMarkdown, assignedHtml };
}

function renderToHtml(markdown: string): string[] {
  const { renderMarkdown, assignedHtml } = loadRenderer();
  // The container itself only receives textContent = '' and appendChild;
  // a plain object with those is enough for the renderer.
  const container = {
    textContent: "",
    appendChild(_child: unknown): void {},
  } as never;
  renderMarkdown(container, markdown);
  return assignedHtml;
}

test("hostile <script> input is escaped, never assigned as markup", () => {
  const html = renderToHtml('<script>alert("xss")</script>');
  assert.ok(html.length > 0);
  for (const chunk of html) {
    assert.doesNotMatch(chunk, /<script>/i);
    assert.match(chunk, /&lt;script&gt;/);
  }
});

test("hostile <img onerror> input is escaped, never an element", () => {
  const html = renderToHtml('<img src="x" onerror="alert(1)">');
  for (const chunk of html) {
    // No <img> element is ever created; the attribute may still appear
    // inside escaped text (onerror=&quot;...), which is inert.
    assert.doesNotMatch(chunk, /<img/i);
    assert.doesNotMatch(chunk, / onerror="/i);
    assert.match(chunk, /&lt;img/);
  }
});

test("javascript: link targets are never linked", () => {
  const html = renderToHtml("[click me](javascript:alert(1))");
  for (const chunk of html) {
    // No anchor is ever generated for a javascript: target.
    assert.doesNotMatch(chunk, /<a /i);
    assert.doesNotMatch(chunk, /href="javascript:/i);
  }
  // The raw text is still shown (escaped), just not as a link.
  assert.match(html.join(""), /click me/);
});

test("http(s) links are allowed with rel=noopener, and other schemes are not", () => {
  const html = renderToHtml("[ok](https://example.com) [bad](data:text/html,<script>)");
  const joined = html.join("");
  assert.match(joined, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  // data: is not linked; its text may still appear escaped, never as an href.
  assert.doesNotMatch(joined, /href="data:/i);
});

test("event-handler attributes and iframe/svg injection are escaped", () => {
  const html = renderToHtml('<svg onload="alert(1)"><iframe src="https://evil.example"></iframe>');
  for (const chunk of html) {
    // No element is ever created: angle brackets are escaped. The words
    // may still appear inside escaped text (e.g. onload=&quot;...),
    // which is inert — assert on the markup forms, not the words.
    assert.doesNotMatch(chunk, /<svg/i);
    assert.doesNotMatch(chunk, /<iframe/i);
    assert.doesNotMatch(chunk, / onload="/i);
    assert.doesNotMatch(chunk, /<[^>]*onload=/i);
    assert.match(chunk, /&lt;svg/);
  }
});

test("legitimate markdown still renders: bold, code, headings, lists", () => {
  const html = renderToHtml("# Title\n\nSome **bold** and `code` text.\n\n- one\n- two");
  const joined = html.join("");
  assert.match(joined, /<strong>bold<\/strong>/);
  assert.match(joined, /<code>code<\/code>/);
  // The heading tag itself is the created element, not part of the
  // assigned HTML; the assigned string carries the escaped heading text.
  assert.match(joined, /Title/);
  assert.match(joined, /one/);
  assert.match(joined, /two/);
});

test("code spans do not interpret markup inside them", () => {
  const html = renderToHtml("`<b>not bold</b>`");
  const joined = html.join("");
  assert.doesNotMatch(joined, /<b>not bold<\/b>/);
  assert.match(joined, /&lt;b&gt;not bold&lt;\/b&gt;/);
});

test("fenced code blocks carry raw text, never parsed as HTML", () => {
  const { renderMarkdown, assignedHtml } = loadRenderer();
  const container = { textContent: "", appendChild(_c: unknown): void {} } as never;
  renderMarkdown(container, "```\n<script>alert(1)</script>\n```");
  // Code blocks use textContent (not innerHTML), so nothing hostile is
  // ever assigned as HTML for this input.
  assert.equal(assignedHtml.length, 0);
});
