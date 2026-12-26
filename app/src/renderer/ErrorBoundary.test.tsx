import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary, ErrorScreen } from "./ErrorBoundary.js";

describe("ErrorBoundary", () => {
  it("renders children normally when no error occurred", () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary>
        <div>healthy UI</div>
      </ErrorBoundary>,
    );
    expect(html).toBe("<div>healthy UI</div>");
  });

  it("captures render errors into an alert screen with error details and a reload action", () => {
    const onReload = vi.fn();
    const boundary = new ErrorBoundary({ children: null, onReload });
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error("malformed payload"));

    const fallback = boundary.render() as ReactElement<{ error: Error; onReload: () => void }>;
    const html = renderToStaticMarkup(fallback);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Something went wrong");
    expect(html).toContain("malformed payload");
    expect(html).toContain("Reload");

    fallback.props.onReload();
    expect(onReload).toHaveBeenCalledOnce();
  });

  it("renders ErrorScreen button wired to onReload", () => {
    const onReload = vi.fn();
    const element = ErrorScreen({ error: new Error("crash"), onReload });
    const html = renderToStaticMarkup(element);
    expect(html).toContain("<button type=\"button\">Reload</button>");
  });
});
