import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import vm from "node:vm";
// The same Mermaid build the app draws with, embedded in the binary at compile time.
import mermaidSource from "../../../apps/macos/Sources/Knock/Resources/Mermaid/mermaid.min.js" with { type: "text" };
import { ArtifactError } from "./stage";

// The shim parses a .mmd file before it stages it, so an agent gets a fixable error instead of a
// diagram the app cannot draw (docs/decisions/2026-12-15-check-mermaid-in-shim.md).
//
// Mermaid runs in its own vm context with a small fake DOM: parsing needs no real DOM, only a few
// globals that Mermaid and its bundled DOMPurify look for at load time. Only syntax errors reject a
// file. Any other error (a gap in the fake DOM) lets the file through: the check never blocks a
// diagram the app can draw.

export const DIAGRAM_PARSE_HINT =
  "Common causes: a ; or # or quotes inside a label. Mermaid reads ; as a new line. Use a comma or the word and.";

type Mermaid = { parse: (text: string) => Promise<unknown> };

let loaded: Mermaid | null | undefined;

function loadMermaid(): Mermaid | null {
  if (loaded !== undefined) return loaded;
  try {
    const noop = () => {};
    class Node {}
    class Element extends Node {}
    class HTMLElement extends Element {}
    class DocumentFragment extends Node {}
    class HTMLTemplateElement extends HTMLElement {}
    class HTMLFormElement extends HTMLElement {}
    class NamedNodeMap {}
    class Text extends Node {}
    class Comment extends Node {}
    const el = () =>
      Object.assign(new HTMLElement(), {
        setAttribute: noop,
        getAttribute: () => null,
        appendChild: noop,
        removeChild: noop,
        addEventListener: noop,
        querySelector: () => null,
        querySelectorAll: () => [],
        childNodes: [],
        style: {},
      });
    const document = {
      nodeType: 9,
      createElement: el,
      createElementNS: el,
      createTextNode: el,
      createDocumentFragment: el,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: noop,
      body: el(),
      head: el(),
      documentElement: el(),
      currentScript: null,
      implementation: { createHTMLDocument: () => ({ createElement: el, body: el(), documentElement: el() }) },
    };
    const sandbox: Record<string, unknown> = {
      console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
      setTimeout,
      clearTimeout,
      queueMicrotask,
      structuredClone,
      document,
      navigator: { userAgent: "" },
      location: { href: "" },
      Node,
      Element,
      HTMLElement,
      DocumentFragment,
      HTMLTemplateElement,
      HTMLFormElement,
      NamedNodeMap,
      Text,
      Comment,
      NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_PROCESSING_INSTRUCTION: 64, SHOW_COMMENT: 128 },
      DOMParser: class {
        parseFromString() {
          return document;
        }
      },
      addEventListener: noop,
      removeEventListener: noop,
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(mermaidSource as unknown as string, context);
    const mermaid = (context as { mermaid?: Mermaid }).mermaid;
    loaded = mermaid && typeof mermaid.parse === "function" ? mermaid : null;
  } catch {
    loaded = null;
  }
  return loaded;
}

// A Mermaid syntax error: the jison parser ("Parse error on line N"), the lexer, or text that names
// no diagram type. Anything else is a gap in the fake DOM, not a problem in the file.
function isSyntaxError(message: string): boolean {
  return /^(Parse error|Lexical error)/.test(message) || message.startsWith("No diagram type detected");
}

// Throws ArtifactError diagram_parse_error when the Mermaid text does not parse. Resolves otherwise.
export async function checkMermaidText(text: string): Promise<void> {
  const mermaid = loadMermaid();
  if (!mermaid) return;
  let message: string;
  try {
    await mermaid.parse(text);
    return;
  } catch (err) {
    message = String((err as { message?: unknown })?.message ?? err);
  }
  if (!isSyntaxError(message)) return;
  const detail = message.split("\n").slice(0, 3).join("\n");
  throw new ArtifactError(
    `Waggle cannot draw this diagram. Mermaid says:\n${detail}\n${DIAGRAM_PARSE_HINT} Fix the file and send it again.`,
    "diagram_parse_error",
  );
}

type LooseArtifact = { type?: unknown; path?: unknown } & Record<string, unknown>;

// Checks every .mmd diagram in a waggle_ask or waggle_update call (artifact and artifacts[]). Other
// artifacts, .svg diagrams and files that cannot be read pass: staging reports those problems.
export async function checkDiagramArtifacts(cwd: string, input: Record<string, unknown>): Promise<void> {
  const list: LooseArtifact[] = [];
  if (input.artifact && typeof input.artifact === "object") list.push(input.artifact as LooseArtifact);
  if (Array.isArray(input.artifacts)) {
    for (const a of input.artifacts) if (a && typeof a === "object") list.push(a as LooseArtifact);
  }
  for (const artifact of list) {
    if (artifact.type !== "diagram" || typeof artifact.path !== "string") continue;
    if (extname(artifact.path).toLowerCase() !== ".mmd") continue;
    let text: string;
    try {
      text = readFileSync(resolve(cwd, artifact.path), "utf8");
    } catch {
      continue;
    }
    await checkMermaidText(text);
  }
}
