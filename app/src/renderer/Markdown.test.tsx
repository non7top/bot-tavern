import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageMarkdown, mentionsUser, prepareMessageMarkdown } from "./Markdown.js";

const render = (content: string) => renderToStaticMarkup(<MessageMarkdown content={content} />);

describe("prepareMessageMarkdown", () => {
  it("separates a leading mention from a block opener on the first line", () => {
    expect(prepareMessageMarkdown("@user > [!IMPORTANT]\n> hello")).toBe("@user\n\n> [!IMPORTANT]\n> hello");
    expect(prepareMessageMarkdown("@all # Heading")).toBe("@all\n\n# Heading");
    expect(prepareMessageMarkdown("@alpha - item 1\n- item 2")).toBe("@alpha\n\n- item 1\n- item 2");
    expect(prepareMessageMarkdown("@alpha ```ts\nconst x = 1;\n```")).toBe("@alpha\n\n```ts\nconst x = 1;\n```");
  });

  it("leaves inline prose after a leading mention untouched", () => {
    expect(prepareMessageMarkdown("@alpha what do you think?")).toBe("@alpha what do you think?");
  });
});

describe("MessageMarkdown", () => {
  it("renders a leading mention followed by an IMPORTANT alert and inline markdown", () => {
    const html = render(
      '@user > [!IMPORTANT]\n> **# alpha:** "Drop the next job - prose, docs, or tearing holes in `@beta`\'s plans - I\'m locked in!"',
    );
    expect(html).toContain('<span class="md-mention md-mention-user">@user</span>');
    expect(html).toContain('class="markdown-alert markdown-alert-important"');
    expect(html).toContain('data-alert="important"');
    expect(html).toContain("<span>Important</span>");
    expect(html).toContain("<strong># alpha:</strong>");
    expect(html).toContain("<code>@beta</code>");
    expect(html).not.toContain("> [!IMPORTANT]");
    expect(html).not.toContain('<span class="md-mention">@beta</span>');
  });

  it("renders all five GitHub alert callout types, case-insensitively", () => {
    for (const [tag, kind, label] of [
      ["NOTE", "note", "Note"],
      ["TIP", "tip", "Tip"],
      ["important", "important", "Important"],
      ["WARNING", "warning", "Warning"],
      ["CAUTION", "caution", "Caution"],
    ] as const) {
      const html = render(`> [!${tag}]\n> Body for ${kind}`);
      expect(html).toContain(`class="markdown-alert markdown-alert-${kind}"`);
      expect(html).toContain(`<span>${label}</span>`);
      expect(html).toContain(`<p>Body for ${kind}</p>`);
    }
  });

  it("handles a blank quote line after the alert marker and an Iris tip", () => {
    const blankAfter = render("> [!TIP]\n>\n> `Iris:` Concise summary.");
    expect(blankAfter).toContain('class="markdown-alert markdown-alert-tip"');
    expect(blankAfter).toContain("<code>Iris:</code> Concise summary.");

    const iris = render("> [!TIP]\n> `Iris:` Ready to help!");
    expect(iris).toContain('class="markdown-alert markdown-alert-tip"');
    expect(iris).toContain("<span>Tip</span>");
    expect(iris).toContain("<code>Iris:</code> Ready to help!");
  });

  it("keeps plain blockquotes and inline [!NOTE] text as normal blockquotes", () => {
    const plain = render("> just a quote");
    expect(plain).toContain("<blockquote>\n<p>just a quote</p>\n</blockquote>");
    expect(plain).not.toContain("markdown-alert");

    const inlineTag = render("> [!NOTE] not a standalone marker");
    expect(inlineTag).toContain("<blockquote>");
    expect(inlineTag).not.toContain("markdown-alert");
  });

  it("renders GFM features and preserves single newlines as line breaks", () => {
    const html = render(
      [
        "## Status",
        "",
        "Line one",
        "Line two",
        "",
        "- [x] Done",
        "- [ ] Todo",
        "",
        "| Name | State |",
        "| --- | --- |",
        "| hub | ok |",
        "",
        "```ts",
        "const ok = true;",
        "```",
      ].join("\n"),
    );
    expect(html).toContain("<h2>Status</h2>");
    expect(html).toContain("Line one<br/>\nLine two");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Name</th>");
    expect(html).toContain("<td>hub</td>");
    expect(html).toContain('<pre><code class="language-ts">const ok = true;\n</code></pre>');
  });

  it("highlights mentions outside code and links, ignoring email addresses", () => {
    const html = render("Ping @alpha and mail user@example.com or check https://example.com/@beta");
    expect(html).toContain('<span class="md-mention">@alpha</span>');
    expect(html).not.toContain('<span class="md-mention">@example</span>');
    expect(html).toContain('<a href="https://example.com/@beta" target="_blank" rel="noreferrer noopener">');
  });

  it("marks a mention of the user apart from others", () => {
    expect(render("done, @User")).toContain('class="md-mention md-mention-user"');
    expect(mentionsUser("@alpha then @user.")).toBe(true);
    expect(mentionsUser("mail me@user.example or ask @username")).toBe(false);
  });

  it("keeps multiplication stars and single tildes as typed", () => {
    for (const text of ["x=(125*700^2)/(250*600^2)=0.68", "add N*ea to Mx (giving 910). Adds N*ea.", "e*a и b*c", "~300 mm up to ~500 mm"]) {
      expect(render(text)).toContain(text);
    }
    expect(render("an *italic* word and **bold**")).toContain("<em>italic</em> word and <strong>bold</strong>");
  });

  it("neutralizes unsafe HTML, javascript links, and remote images", () => {
    const html = render("Text <script>alert(1)</script> [click](javascript:alert(1)) ![pic](https://example.com/x.png)");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<span>click</span>");
    expect(html).not.toContain("<img");
    expect(html).toContain("[image: pic]");
  });
});
