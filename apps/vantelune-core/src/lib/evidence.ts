// Completion-evidence checker — Evidence module for Moon Base AI.
// Pure, dependency-free: no imports from other Vantelune Core modules, no fetch,
// no secrets, no D1, no filesystem. A claim alone is never evidence.

export interface BuildResult {
  command: string;
  exitCode: number;
  outputSummary?: string;
}

export interface Evidence {
  filesChanged: string[];
  buildResults: BuildResult[];
  executionLogs?: string[];
  verificationInstructions: string[];
  commitHash?: string | null;
}

export interface CompletionRecord {
  taskId: string;
  title?: string;
  evidence: Evidence | null;
  claim?: string;
}

export interface EvidenceCheckResult {
  valid: boolean;
  missing: string[];
}

function nonEmptyStrings(values: readonly string[] | undefined): string[] {
  if (!values) return [];
  return values.filter((v) => typeof v === "string" && v.trim().length > 0);
}

export function validateCompletionEvidence(record: CompletionRecord): EvidenceCheckResult {
  const missing: string[] = [];
  const evidence = record?.evidence;

  if (!evidence) {
    missing.push("no evidence attached");
    return { valid: false, missing };
  }

  if (nonEmptyStrings(evidence.filesChanged).length === 0) {
    missing.push("no files changed listed");
  }

  if (!evidence.buildResults || evidence.buildResults.length === 0) {
    missing.push("no build/test results recorded");
  } else {
    for (const result of evidence.buildResults) {
      if (result.exitCode !== 0) {
        missing.push(`build/test failed: ${result.command} exited ${result.exitCode}`);
      }
    }
  }

  if (nonEmptyStrings(evidence.verificationInstructions).length === 0) {
    missing.push("no verification instructions");
  }

  if (nonEmptyStrings(evidence.executionLogs).length === 0) {
    missing.push("no execution log recorded");
  }

  return { valid: missing.length === 0, missing };
}

export function isVerifiedComplete(record: CompletionRecord): boolean {
  return validateCompletionEvidence(record).valid;
}

export function summarizeEvidence(evidence: Evidence): string {
  const files = nonEmptyStrings(evidence.filesChanged).length;
  const checks = evidence.buildResults ?? [];
  const passed = checks.filter((r) => r.exitCode === 0).length;
  const firstInstruction = nonEmptyStrings(evidence.verificationInstructions)[0] ?? "none";
  return `${files} files, ${passed} checks passed, verify: ${firstInstruction}`;
}
