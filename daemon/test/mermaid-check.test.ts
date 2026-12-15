import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDiagramArtifacts, checkMermaidText, DIAGRAM_PARSE_HINT } from "../src/artifacts/mermaid-check";
import { ArtifactError } from "../src/artifacts/stage";
import { ARTIFACT_ERROR_CODES } from "../src/protocol/error-codes";

const fixtures = join(import.meta.dir, "fixtures", "mermaid");

async function errorOf(p: Promise<unknown>): Promise<ArtifactError | null> {
  try {
    await p;
    return null;
  } catch (err) {
    return err as ArtifactError;
  }
}

describe("Mermaid check in the shim (2026-12-15-check-mermaid-in-shim)", () => {
  test("the demo sync flow with a ; in a message fails with line 12 and the hint", async () => {
    const err = await errorOf(checkDiagramArtifacts(fixtures, { artifact: { type: "diagram", path: "sync-flow-semicolon.mmd" } }));
    expect(err).toBeInstanceOf(ArtifactError);
    expect(err!.errorCode).toBe("diagram_parse_error");
    expect(err!.message).toContain("Parse error on line 12");
    expect(err!.message).toContain(DIAGRAM_PARSE_HINT);
  });

  test("the same flow with a comma passes", async () => {
    await checkDiagramArtifacts(fixtures, { artifact: { type: "diagram", path: "sync-flow-comma.mmd" } });
  });

  test("artifacts[] is checked too", async () => {
    const err = await errorOf(
      checkDiagramArtifacts(fixtures, {
        artifacts: [
          { type: "markdown", content: "# x" },
          { type: "diagram", path: "sync-flow-semicolon.mmd", name: "Sync flow" },
        ],
      }),
    );
    expect(err?.errorCode).toBe("diagram_parse_error");
  });

  test("valid diagrams of the common types pass", async () => {
    const good = [
      "flowchart LR\n  A[Sign up] --> B{Has account?}\n  B -->|yes| C[Notes]\n  B -->|no| D[Form]\n",
      "flowchart TD\n  A[One; two] --> B\n",
      "classDiagram\n  class Note {\n    +id: string\n  }\n  Note --> User\n",
      "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Saved\n",
      "erDiagram\n  USER ||--o{ NOTE : writes\n",
      "gantt\n  title Plan\n  section A\n  Task :a1, 2026-12-15, 3d\n",
      'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85\n',
      "mindmap\n  root((fieldnote))\n    Sync\n    Share\n",
      "journey\n  title Sign up\n  section Visit\n    Open page: 5: User\n",
      "sequenceDiagram\n  A->>B: hi, there\n",
    ];
    for (const text of good) await checkMermaidText(text);
  });

  test("syntax errors in other types fail", async () => {
    for (const text of ["flowchart LR\n  A --> B(\n", "erDiagram\n  USER ||--o{ NOTE writes\n", "nonsense here\n"]) {
      const err = await errorOf(checkMermaidText(text));
      expect(err?.errorCode).toBe("diagram_parse_error");
    }
  });

  test("an .svg diagram, a missing file and other artifacts pass untouched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "waggle-mmd-"));
    try {
      writeFileSync(join(dir, "flow.svg"), "not even svg; staging checks it");
      await checkDiagramArtifacts(dir, {
        artifact: { type: "diagram", path: "flow.svg" },
        artifacts: [{ type: "diagram", path: "missing.mmd" }, { type: "screenshot", path: "x.png" }],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("diagram_parse_error is a known artifact error code", () => {
    expect(ARTIFACT_ERROR_CODES).toContain("diagram_parse_error");
  });
});
