# Do all worktrees of one repo count as one project?

Decided: 2026-12-18 · Case: c_d354d4cc-c53d-4598-ab62-6f2c21845b3c (follows c_5c00caa9-703b-4859-a1b4-b8009a97ff8f) · Build approved: c_b822877f-aa15-4fd9-8cde-787ac7e8177a

## Question and choice
Today a project is the name of the folder where the agent works, so each worktree is a new project.

1. Do all worktrees of one repo count as one project? Chosen on case c_5c00caa9: "Yes, as the next change".
2. Three agents work in one repo. What does the Working list show? Chosen: "One row per agent". "Each agent keeps its own row. The title is the work, and the project comes after it."
3. Do your past decisions move into the project? Chosen: "Bring them in". "Past asks move to their repo when the match is safe. The others stay under their old folder."

4. Is the build right? Chosen on case c_b822877f: "Approve: merge it and release 0.2.89 from this Mac".

## Why
- The operator picked the recommended option on both design questions, with no comment.
- Mine: for Waggle, 474 answered asks sit in nine folders. A new worktree starts with none of them, so an agent can ask the same thing again.
- Mine: the Working list is there to show what the agents do now. A folded row hides that.

## Constraints
- C1. All worktrees of one repo, and its main checkout, are one project. The project name is the folder name of the main checkout.
- C2. Two repos with the same folder name are two projects. The full location of the repo decides, not its name.
- C3. A repo inside another repo is its own project. Work outside git keeps its folder or topic as the project.
- C4. The shim asks git. The daemon never runs git and never reads a project folder.
- C5. A past ask moves only when the match is safe: its folder is in a worktree of the repo, or its folder is gone and all known worktrees beside it belong to that one repo. The shared folder must not hold a main checkout, directly or deeper.
- C6. An ask with no safe match stays under its old folder name.
- C7. The old folder name is kept, so the move can be undone.
- C8. The decision log, the Stands and Replaced marks, `revisits`, the project guide, the themes and the "Also write to docs/decisions/" switch work across all worktrees of the repo.
- C9. The Working list has one row per working agent. The title is the session title, and the meta line starts with the project.
- C10. An older shim that does not send the repo still works, with the folder name as its project.
- C11. No new network call. No new macOS permission prompt.
- C12. Two spellings of one folder are one folder. The shim follows the links, and the daemon reads its answers.
- C13. What the shim cannot see counts as another repo, so the ask stays where it is.
- C14. A project location is an id. The app and the connectors show only its last folder.

## Ruled out
- One row per project: you need a click to see what each agent does.
- Only from now on: agents do not see what you decided before.
- Match by the nearest shared folder only: measured on real data, this rule moved 186 asks with no good proof. Some went to the wrong repo.

## Comments
none

## Open questions
- A repo that you move to another folder becomes a new project. Not planned now.

## Sources
- Cases c_d354d4cc-c53d-4598-ab62-6f2c21845b3c and c_5c00caa9-703b-4859-a1b4-b8009a97ff8f
- Local data on 18 December 2026 (`knock.db`, read only): 3,370 asks. 2,544 have a folder on disk inside a repo, 610 match by C5's second rule, 216 have no safe match.
- The build on a copy of that data: 3,196 of 3,431 asks moved, none lost, the same result in 8 connection orders.
- daemon/src/sessions/naming.ts (`projectName`), daemon/src/server.ts (`session.hello`), apps/macos/Sources/Knock/Queue/HomeCards.swift
- Prototypes "Working list" and "Past decisions" (`.scratch/repo-projects/`, not committed)
