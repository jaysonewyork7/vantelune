/* Vantelune — command-centre UI. Plain JS, no framework, no CDN.
   Every number shown comes from the live API. */

const $ = (id) => document.getElementById(id);

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `request failed: ${res.status}`);
  return body;
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusClass(status) {
  return `st-${String(status).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

async function loadHealth() {
  const data = await api("/api/health");
  const s = data.summary;
  $("health").innerHTML =
    `Tasks: <strong>${s.tasks.completed}/${s.tasks.total} completed</strong> ` +
    `(${s.tasks.pending} pending, ${s.tasks.claimed + s.tasks.running} in progress, ${s.tasks.deadLettered} dead-lettered) &nbsp;·&nbsp; ` +
    `Cycles: <strong>${s.cycles}</strong> (current: ${esc(s.currentCycleId || "none")}) &nbsp;·&nbsp; ` +
    `Cost: <strong>$${s.totalCostUsd.toFixed(2)}</strong> &nbsp;·&nbsp; ` +
    `Audit entries: <strong>${s.auditEntries}</strong> (${s.auditValid ? "chain valid" : "CHAIN BROKEN"}) &nbsp;·&nbsp; ` +
    `Agents: <strong>${s.agents.executing} executing / ${s.agents.blocked} blocked</strong> (registry) &nbsp;·&nbsp; ` +
    `Test runs: <strong>${s.testRuns}</strong>`;
  const f = data.foundation;
  $("provenance").textContent =
    `Foundation provenance: ${f.product} — ${f.testsPassed} tests passing (recorded snapshot — re-verify), ${f.tasksCompleted} tasks across ${f.cyclesCompleted} cycles, $${f.costUsd}. ` +
    `That is Vantelune Core's history, not Vantelune accomplishments. Vantelune starts at 0 tasks / 0 cycles. ` +
    `As of ${String(f.asOf).slice(0, 10)} · Source: ${f.source}${f.stale ? " (stale — recorded snapshot)" : ""}.`;
}

async function loadPriorities() {
  const { objectives, ranked } = await api("/api/priorities");
  $("priorities").innerHTML =
    `<h3>Objectives (${objectives.length})</h3>` +
    (objectives.length === 0
      ? "<p>No objectives recorded yet.</p>"
      : `<ul>` + objectives.map((o) => `<li><strong>${esc(o.id)}</strong> — ${esc(o.statement)}${o.department ? ` <span class="muted">(${esc(o.department)})</span>` : ""}</li>`).join("") + `</ul>`) +
    `<h3>Prioritised open tasks (${ranked.length})</h3>` +
    (ranked.length === 0
      ? "<p>No open tasks to prioritise.</p>"
      : `<table><thead><tr><th>Score</th><th>Task</th><th>Owner</th><th>Status</th><th>Why this rank</th></tr></thead><tbody>` +
        ranked
          .map(
            (r) => `<tr><td><strong>${r.score}</strong></td><td>${esc(r.title)}<br><span class="muted">${esc(r.taskId)}</span></td><td>${esc(r.owner)}</td><td>${esc(r.engineStatus)}</td><td>${r.reasons.map(esc).join("<br>")}</td></tr>`,
          )
          .join("") +
        `</tbody></table>`);
}

async function loadPlans() {
  const { plans } = await api("/api/plans");
  $("plans").innerHTML =
    plans.length === 0
      ? "<p>No plans yet. Build one from a command above.</p>"
      : plans
          .map(
            (p) => `<h3>${esc(p.id)} — ${esc(p.command)} <span class="${statusClass(p.status)}">${esc(p.status)}</span>${p.approvalRequired ? ` <span class="st-blocked">Founder approval required</span>` : ""}</h3>
            <table><thead><tr><th>Step</th><th>Title</th><th>Owner</th><th>Verification criteria</th><th>Depends on</th><th>Engine task</th></tr></thead><tbody>` +
              p.steps
                .map(
                  (s) => `<tr><td>${esc(s.stepId)}</td><td>${esc(s.title)}</td><td>${esc(s.ownerName)}<br><span class="muted">${esc(s.owner)}</span></td><td>${esc(s.verificationCriteria)}</td><td>${esc(s.dependsOn || "—")}</td><td>${esc(s.taskId || "not registered (proposed)")}</td></tr>`,
                )
                .join("") +
              `</tbody></table>`,
          )
          .join("");
}

async function loadAgents() {
  const { agents } = await api("/api/agents");
  $("agents").innerHTML =
    `<table><thead><tr><th>ID</th><th>Agent</th><th>Department</th><th>Mission</th><th>Permissions (least-privilege)</th><th>Registry status</th><th>Live status (real tasks)</th><th>Performance (real records)</th></tr></thead><tbody>` +
    agents
      .map(
        (a) => `<tr>
          <td>${esc(a.id)}</td>
          <td><strong>${esc(a.name)}</strong><br><span class="muted">${esc(a.deliverable)}</span></td>
          <td>${esc(a.department)}</td>
          <td>${esc(a.mission)}<br><span class="muted">Deadline: ${esc(a.deadline)}</span><br><span class="muted">Verify: ${esc(a.verificationCriteria)}</span></td>
          <td class="mono">${(a.permissions || []).map(esc).join("<br>") || "—"}</td>
          <td><span class="${statusClass(a.missionStatus)}">${esc(a.missionStatus)}</span>${a.blocker ? `<br><span class="muted">${esc(a.blocker)}</span>` : ""}</td>
          <td><span class="${statusClass(a.live.status)}">${esc(a.live.status)}</span><br><span class="muted">${esc(a.live.detail)}</span></td>
          <td>${a.live.performance.assigned} assigned · ${a.live.performance.verifiedCompleted} verified · ${a.live.performance.failed} failed<br><span class="muted">success rate: ${a.live.performance.successRate === null ? "n/a (no tasks yet)" : `${(a.live.performance.successRate * 100).toFixed(0)}%`}</span></td>
        </tr>`,
      )
      .join("") +
    `</tbody></table>`;
}

function evidenceForm(taskId) {
  return `<details class="evidence"><summary>Complete with evidence</summary>
    <label>Files changed (comma-separated)<input data-ev="files" type="text" placeholder="src/store.ts, tests/engine.test.ts"></label>
    <label>Build/test command<input data-ev="cmd" type="text" value="npm test"></label>
    <label>Exit code<input data-ev="exit" type="number" value="0"></label>
    <label>Verification instructions<input data-ev="verify" type="text" placeholder="Re-run npm test; check the task in the audit log"></label>
    <label>Execution log<input data-ev="log" type="text" placeholder="npm test: N pass, 0 fail"></label>
    <button type="button" data-complete="${esc(taskId)}">Complete task</button>
    <span class="result"></span>
  </details>`;
}

async function loadTasks() {
  const { tasks } = await api("/api/tasks");
  if (tasks.length === 0) {
    $("tasks").innerHTML = "<p>No tasks registered yet in Vantelune. Register one above — the engine starts cycle-0001 on the first registration.</p>";
    return;
  }
  $("tasks").innerHTML =
    `<table><thead><tr><th>ID</th><th>Title</th><th>Owner</th><th>Priority</th><th>Engine status</th><th>Event-derived</th><th>Attempts</th><th>Actions</th></tr></thead><tbody>` +
    tasks
      .map(
        (t) => `<tr>
          <td>${esc(t.id)}</td>
          <td><strong>${esc(t.title)}</strong><br><span class="muted">${esc(t.businessValue)}</span><br><span class="muted">key: ${esc(t.idempotencyKey)}</span></td>
          <td>${esc(t.owner)}</td>
          <td>${t.priority}</td>
          <td><span class="${statusClass(t.status)}">${esc(t.status)}</span></td>
          <td><span class="${statusClass(t.directiveStatus)}">${esc(t.directiveStatus)}</span></td>
          <td>${t.attempts}/${t.maxAttempts}${t.lastError ? `<br><span class="muted">${esc(t.lastError)}</span>` : ""}${t.evidence ? `<br><span class="muted">evidence: ${t.evidence.filesChanged.length} file(s)</span>` : ""}</td>
          <td>
            <button type="button" data-fail="${esc(t.id)}">Fail</button>
            ${t.status === "claimed" || t.status === "running" ? evidenceForm(t.id) : ""}
          </td>
        </tr>`,
      )
      .join("") +
    `</tbody></table>`;
}

async function loadEvents() {
  const { events } = await api("/api/events");
  const recent = events.slice(-30).reverse();
  $("events").innerHTML =
    recent.length === 0
      ? "<p>No events yet. Register a task or send a Founder command.</p>"
      : `<table><thead><tr><th>ID</th><th>Time</th><th>Task</th><th>Type</th><th>Detail</th></tr></thead><tbody>` +
        recent
          .map(
            (e) => `<tr><td>${esc(e.id)}</td><td>${esc(e.timestamp)}</td><td>${esc(e.taskId || "—")}</td><td>${esc(e.type)}</td><td>${esc(e.detail)}</td></tr>`,
          )
          .join("") +
        `</tbody></table><p class="muted">Showing ${recent.length} of ${events.length} events.</p>`;
}

async function loadAudit() {
  const data = await api("/api/audit");
  const os = data.os;
  const entries = os.entries.slice(-20).reverse();
  $("audit").innerHTML =
    `<p>OS audit chain: <strong class="${os.valid ? "st-verified" : "st-failed"}">${os.valid ? "VALID" : `BROKEN at index ${os.brokenIndex} (${os.reason})`}</strong> ` +
    `(${os.entries.length} entries) &nbsp;·&nbsp; Engine log chain: <strong class="${data.engine.valid ? "st-verified" : "st-failed"}">${data.engine.valid ? "VALID" : `BROKEN at index ${data.engine.brokenIndex} (${data.engine.reason})`}</strong></p>` +
    (entries.length === 0
      ? "<p>No audit entries yet.</p>"
      : `<table><thead><tr><th>Time</th><th>Action</th><th>Task</th><th>Owner</th><th>Evidence</th><th>Hash</th></tr></thead><tbody>` +
        entries
          .map(
            (e) => `<tr><td>${esc(e.timestamp)}</td><td>${esc(e.action)}</td><td>${esc(e.taskId || "—")}</td><td>${esc(e.owner || "—")}</td><td>${esc(e.evidenceSummary || "—")}</td><td class="mono">${esc(e.entryHash.slice(0, 12))}…</td></tr>`,
          )
          .join("") +
        `</tbody></table><p class="muted">Showing ${entries.length} of ${os.entries.length} entries.</p>`);
}

async function loadMilestones() {
  const { milestones, testRuns } = await api("/api/milestones");
  $("milestones").innerHTML =
    `<h3>Milestones</h3><table><thead><tr><th>ID</th><th>Title</th><th>Owner</th><th>Target</th><th>Status</th></tr></thead><tbody>` +
    milestones
      .map(
        (m) => `<tr><td>${esc(m.id)}</td><td><strong>${esc(m.title)}</strong></td><td>${esc(m.owner)}</td><td>${esc(m.target)}</td><td><span class="${statusClass(m.status)}">${esc(m.status)}</span></td></tr>`,
      )
      .join("") +
    `</tbody></table>` +
    `<h3>Test runs</h3>` +
    (testRuns.length === 0
      ? "<p>No test runs recorded yet. Run <code>npm test</code> then <code>npm run record-test-run</code> to record one.</p>"
      : `<table><thead><tr><th>ID</th><th>Command</th><th>Exit</th><th>Passed</th><th>Failed</th><th>Duration</th><th>Time</th></tr></thead><tbody>` +
        testRuns
          .map(
            (r) => `<tr><td>${esc(r.id)}</td><td class="mono">${esc(r.command)}</td><td>${r.exitCode}</td><td>${r.passed}</td><td>${r.failed}</td><td>${r.durationMs} ms</td><td>${esc(r.timestamp)}</td></tr>`,
          )
          .join("") +
        `</tbody></table>`);
}

async function loadFounderTasks() {
  const { tasks } = await api("/api/command/tasks");
  $("founder-tasks").innerHTML =
    tasks.length === 0
      ? "<p>No proposed Founder tasks yet.</p>"
      : `<table><thead><tr><th>ID</th><th>Title</th><th>Category</th><th>Owner</th><th>Status</th><th>Approval gate</th></tr></thead><tbody>` +
        tasks
          .map(
            (t) => `<tr><td>${esc(t.id)}</td><td><strong>${esc(t.title)}</strong><br><span class="muted">${esc(t.commandRef)}</span></td><td>${esc(t.category)}</td><td>${esc(t.owner)}</td><td>${esc(t.status)}</td><td>${t.approvalGate ? "Founder" : "none"}</td></tr>`,
          )
          .join("") +
        `</tbody></table>`;
}

async function refreshAll() {
  await Promise.all([loadHealth(), loadPriorities(), loadPlans(), loadAgents(), loadTasks(), loadEvents(), loadAudit(), loadMilestones(), loadFounderTasks()]);
}

$("objective-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/objectives", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        statement: $("objective-statement").value,
        department: $("objective-department").value || null,
      }),
    });
    $("claim-result").textContent = `Recorded objective ${result.objective.id}.`;
    $("objective-form").reset();
  } catch (error) {
    $("claim-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("plan-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: $("plan-command").value }),
    });
    if (result.kind === "clarification") {
      $("claim-result").textContent = `Clarification: ${result.question}`;
    } else {
      const plan = result.plan;
      $("claim-result").textContent =
        plan.status === "active"
          ? `Plan ${plan.id} active: ${plan.steps.length} steps registered as engine tasks.`
          : `Plan ${plan.id} proposed: ${plan.category} requires Founder approval — no steps registered.`;
      $("plan-form").reset();
    }
  } catch (error) {
    $("claim-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("command-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const command = $("command-input").value;
  try {
    const result = await api("/api/command", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command }),
    });
    if (result.kind === "clarification") {
      $("command-result").textContent = `Clarification: ${result.question}`;
    } else {
      $("command-result").textContent = `Proposed task ${result.task.id}: "${result.task.title}" — ${result.parsed.category}, owner ${result.parsed.owner}, approval gate: ${result.task.approvalGate ? "Founder" : "none"}. Status: proposed only.`;
      $("command-input").value = "";
    }
  } catch (error) {
    $("command-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("task-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: $("task-title").value,
        owner: $("task-owner").value,
        priority: Number($("task-priority").value),
        idempotencyKey: $("task-key").value || undefined,
      }),
    });
    $("claim-result").textContent = `Registered ${result.task.id}.`;
    $("task-form").reset();
    $("task-priority").value = "3";
  } catch (error) {
    $("claim-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("claim-btn").addEventListener("click", async () => {
  try {
    const result = await api("/api/tasks/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workerId: "vantelune-ui" }),
    });
    $("claim-result").textContent = result.task ? `Claimed ${result.task.id}: ${result.task.title}` : "No due task available to claim.";
  } catch (error) {
    $("claim-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("cycle-btn").addEventListener("click", async () => {
  try {
    const result = await api("/api/cycles/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    $("claim-result").textContent = result.cycle ? `Started ${result.cycle.id} (${result.cycle.taskIds.length} task(s)).` : result.message;
  } catch (error) {
    $("claim-result").textContent = `Error: ${error.message}`;
  }
  await refreshAll();
});

$("guard-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/consequential", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: $("guard-kind").value,
        idempotencyKey: $("guard-key").value,
        detail: $("guard-detail").value,
      }),
    });
    $("guard-result").textContent = result.attempt.message;
  } catch (error) {
    $("guard-result").textContent = `Refused: ${error.message}`;
  }
  await refreshAll();
});

// Task-row actions (fail / complete-with-evidence) are delegated: the
// rows are re-rendered on every refresh.
$("tasks").addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const failId = target.getAttribute("data-fail");
  if (failId) {
    const error = window.prompt(`Fail task ${failId} — error message:`, "manual failure from command centre");
    if (!error) return;
    try {
      const result = await api(`/api/tasks/${encodeURIComponent(failId)}/fail`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ error }),
      });
      $("claim-result").textContent = `Task ${failId} failed (outcome: ${result.outcome}).`;
    } catch (err) {
      $("claim-result").textContent = `Error: ${err.message}`;
    }
    await refreshAll();
    return;
  }
  const completeId = target.getAttribute("data-complete");
  if (completeId) {
    const details = target.closest("details");
    const value = (name) => details.querySelector(`[data-ev="${name}"]`).value;
    const evidence = {
      filesChanged: value("files").split(",").map((s) => s.trim()).filter(Boolean),
      buildResults: [{ command: value("cmd") || "npm test", exitCode: Number(value("exit")) || 0 }],
      verificationInstructions: [value("verify")].filter(Boolean),
      executionLogs: [value("log")].filter(Boolean),
    };
    try {
      await api(`/api/tasks/${encodeURIComponent(completeId)}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ evidence }),
      });
      $("claim-result").textContent = `Task ${completeId} completed with evidence.`;
    } catch (err) {
      $("claim-result").textContent = `Error: ${err.message}`;
    }
    await refreshAll();
  }
});

refreshAll().catch((error) => {
  $("health").textContent = `Failed to load live state: ${error.message}`;
});
