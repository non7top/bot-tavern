import type { ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";

const ALERT_LABELS: Record<AlertKind, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

const ALERT_LINE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i;

// Keep in sync with packages/protocol/src/mention.ts so email addresses are not treated as mentions.
const MENTION_SPLIT = /(?<![A-Za-z0-9_.@/-])(@[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)/g;

const LEADING_MENTION_BEFORE_BLOCK =
  /^([ \t]*(?:@[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*[ \t]+)+)(?=(?:>|#{1,6}(?:[ \t]|$)|```|~~~|[-*+][ \t]|\d{1,9}[.)][ \t]|(?:[-*_][ \t]*){3,}(?:\r?\n|$)|\|))/;

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
  };
}

const SKIP_MENTION_PARENTS = new Set(["code", "inlineCode", "link", "linkReference", "definition", "image", "html"]);

/** Separates leading `@handle` addressing from an immediately following Markdown block opener. */
export function mentionsUser(content: string): boolean {
  return (content.match(MENTION_SPLIT) ?? []).some((token) => token.toLowerCase() === "@user");
}

export function prepareMessageMarkdown(content: string): string {
  const match = LEADING_MENTION_BEFORE_BLOCK.exec(content);
  if (!match?.[1]) {
    return content;
  }
  return `${match[1].trim()}\n\n${content.slice(match[1].length)}`;
}

function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && Object.hasOwn(ALERT_LABELS, value);
}

function transformAlert(node: MdNode): void {
  const first = node.children?.[0];
  if (first?.type !== "paragraph" || !first.children?.length) {
    return;
  }
  const head = first.children[0];
  if (head?.type !== "text" || typeof head.value !== "string") {
    return;
  }
  const match = ALERT_LINE.exec(head.value);
  if (!match?.[1]) {
    return;
  }
  const hasNewline = /\r?\n$/.test(match[0]);
  if (!hasNewline && first.children.length > 1 && first.children[1]?.type !== "break") {
    return;
  }
  const kind = match[1].toLowerCase() as AlertKind;
  const rest = head.value.slice(match[0].length);
  if (rest.length > 0) {
    head.value = rest;
  } else {
    first.children.shift();
    if (first.children[0]?.type === "break") {
      first.children.shift();
    }
  }
  if (first.children.length === 0) {
    node.children?.shift();
  }
  node.data = {
    ...node.data,
    hProperties: {
      ...node.data?.hProperties,
      "data-alert": kind,
    },
  };
}

function walkAlerts(node: MdNode): void {
  if (node.type === "blockquote") {
    transformAlert(node);
  }
  if (node.children) {
    for (const child of node.children) {
      walkAlerts(child);
    }
  }
}

function remarkAlerts() {
  return (tree: MdNode) => {
    walkAlerts(tree);
  };
}

const WORD = /[\p{L}\p{N}]/u;

/** Keeps `a*b ... c*d` as typed: a single star against a letter or digit is multiplication or a symbol, not italics. */
function walkStars(node: MdNode, source: string): void {
  if (!node.children) {
    return;
  }
  node.children = node.children.flatMap((child) => {
    walkStars(child, source);
    const start = child.position?.start.offset;
    const end = child.position?.end.offset;
    if (child.type !== "emphasis" || start === undefined || end === undefined || source[start] !== "*") {
      return [child];
    }
    if (!WORD.test(source.charAt(start - 1)) && !WORD.test(source.charAt(end))) {
      return [child];
    }
    const star = { type: "text", value: "*" };
    return [star, ...(child.children ?? []), { ...star }];
  });
}

function remarkLiteralStars() {
  return (tree: MdNode, file: { value: unknown }) => {
    walkStars(tree, String(file.value));
  };
}

function splitMentions(value: string): MdNode[] | null {
  MENTION_SPLIT.lastIndex = 0;
  let last = 0;
  const out: MdNode[] = [];
  for (let match = MENTION_SPLIT.exec(value); match !== null; match = MENTION_SPLIT.exec(value)) {
    const start = match.index;
    const token = match[1];
    if (!token) {
      continue;
    }
    if (start > last) {
      out.push({ type: "text", value: value.slice(last, start) });
    }
    out.push({
      type: "mention",
      data: { hName: "span", hProperties: { className: token.toLowerCase() === "@user" ? ["md-mention", "md-mention-user"] : ["md-mention"] } },
      children: [{ type: "text", value: token }],
    });
    last = start + token.length;
  }
  if (out.length === 0) {
    return null;
  }
  if (last < value.length) {
    out.push({ type: "text", value: value.slice(last) });
  }
  return out;
}

function walkMentions(node: MdNode): void {
  if (!node.children || SKIP_MENTION_PARENTS.has(node.type)) {
    return;
  }
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const parts = splitMentions(child.value);
      if (parts) {
        next.push(...parts);
        continue;
      }
    } else {
      walkMentions(child);
    }
    next.push(child);
  }
  node.children = next;
}

function remarkMentions() {
  return (tree: MdNode) => {
    walkMentions(tree);
  };
}

function AlertIcon({ kind }: { kind: AlertKind }) {
  switch (kind) {
    case "note":
      return (
        <svg className="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"
          />
        </svg>
      );
    case "tip":
      return (
        <svg className="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"
          />
        </svg>
      );
    case "important":
      return (
        <svg className="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"
          />
        </svg>
      );
    case "warning":
      return (
        <svg className="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"
          />
        </svg>
      );
    case "caution":
      return (
        <svg className="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"
          />
        </svg>
      );
  }
}

const SAFE_URL = /^(?:https?:|mailto:)/i;

function Blockquote({ children, ...props }: { children?: ReactNode; "data-alert"?: unknown }) {
  const alert = props["data-alert"];
  if (isAlertKind(alert)) {
    return (
      <div className={`markdown-alert markdown-alert-${alert}`} data-alert={alert}>
        <p className="markdown-alert-title">
          <AlertIcon kind={alert} />
          <span>{ALERT_LABELS[alert]}</span>
        </p>
        {children}
      </div>
    );
  }
  return <blockquote>{children}</blockquote>;
}

const components: Components = {
  blockquote: ({ node: _node, children, ...props }) => <Blockquote {...props}>{children}</Blockquote>,
  a: ({ node: _node, href, children }) =>
    typeof href === "string" && SAFE_URL.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ node: _node, src, alt }) =>
    typeof src === "string" && src.startsWith("data:image/") ? (
      <img src={src} alt={alt ?? ""} />
    ) : (
      <span className="md-image">[image: {alt || src || "attachment"}]</span>
    ),
};

export function MessageMarkdown({ content }: { content: string }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkLiteralStars, remarkAlerts, remarkBreaks, remarkMentions]} components={components}>
        {prepareMessageMarkdown(content)}
      </Markdown>
    </div>
  );
}
