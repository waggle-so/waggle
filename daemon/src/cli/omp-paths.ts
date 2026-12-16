import { homedir } from "node:os";
import { join } from "node:path";

// omp support: the oh-my-pi config locations, all derived from env so tests can
// point them at temp dirs (the repo never touches the real ~/.omp).
// PI_CODING_AGENT_DIR wins; else agent/ under PI_CONFIG_DIR; else agent/ under
// ~/.omp. Named profiles are out of scope.

// The omp agent dir: where mcp.json, extensions/ and RULES.md live.
export function ompAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  const direct = env.PI_CODING_AGENT_DIR?.trim();
  if (direct) return direct;
  const home = env.HOME?.trim() || homedir();
  const configRoot = env.PI_CONFIG_DIR?.trim() || join(home, ".omp");
  return join(configRoot, "agent");
}
