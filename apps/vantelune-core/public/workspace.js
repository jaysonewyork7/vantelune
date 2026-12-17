// Vantelune Core workspace UI — vanilla JS, no frameworks.
//
// Calls:
//   POST /api/workspace/run        { task, kind, ownerId, provider?, model? }
//   GET  /api/workspace/proposals  -> pending prompt-change drafts
//
// A run can be stopped at any time: the Stop button aborts the fetch with an
// AbortController, and the server reports the run as 'cancelled'.
// Agent output is shown as a draft for human review, never as verified fact.

(function () {
  'use strict';

  var form = document.getElementById('task-form');
  var taskInput = document.getElementById('task');
  var kindInput = document.getElementById('kind');
  var providerInput = document.getElementById('provider');
  var modelInput = document.getElementById('model');
  var runBtn = document.getElementById('run-btn');
  var stopBtn = document.getElementById('stop-btn');
  var refreshBtn = document.getElementById('refresh-proposals-btn');
  var statusEl = document.getElementById('run-status');
  var errorEl = document.getElementById('run-error');
  var noticeEl = document.getElementById('human-review-notice');
  var agentsEl = document.getElementById('agents');
  var combinedWrap = document.getElementById('combined-wrap');
  var combinedEl = document.getElementById('combined');
  var attributionEl = document.getElementById('attribution');
  var proposalsEl = document.getElementById('proposals');

  var currentController = null;

  // Stable per-browser owner id (not an account — just labels this browser's runs).
  function ownerId() {
    try {
      var id = localStorage.getItem('vantelune-core-owner-id');
      if (!id) {
        id = 'owner-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('vantelune-core-owner-id', id);
      }
      return id;
    } catch (e) {
      return 'owner-anonymous';
    }
  }

  function setStatus(text, state) {
    statusEl.textContent = text;
    statusEl.setAttribute('data-state', state || 'idle');
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  }

  function setRunning(running) {
    runBtn.disabled = running;
    stopBtn.disabled = !running;
    taskInput.disabled = running;
    kindInput.disabled = running;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderAgents(agents) {
    agentsEl.innerHTML = '';
    (agents || []).forEach(function (agent) {
      var card = document.createElement('article');
      card.className = 'agent';
      var statusClass = String(agent.status || '').split(' ')[0].toLowerCase();
      var providerModel = [agent.provider, agent.model].filter(Boolean).join(' / ') || 'not specified';
      card.innerHTML =
        '<h3>' + escapeHtml(agent.role || 'agent') +
        '<span class="pill ' + escapeHtml(statusClass) + '">' + escapeHtml(agent.status || '') + '</span></h3>' +
        '<p class="meta">Task: <b>' + escapeHtml(agent.task || '') + '</b><br>' +
        'Provider / model: <b>' + escapeHtml(providerModel) + '</b></p>' +
        '<pre>' + escapeHtml(agent.result || '') + '</pre>';
      agentsEl.appendChild(card);
    });
  }

  function renderResult(result) {
    var status = result.status || 'completed';
    var label = {
      completed: 'Run completed.',
      cancelled: 'Run cancelled — partial results below.',
      partial: 'Run finished partially — see notes below.'
    }[status] || 'Run finished.';
    setStatus(label + (result.runId ? ' Run ID: ' + result.runId : ''), status);

    // Human-review notice for consequential-decision guard responses.
    var needsReview = (result.combinedAnswer || '').indexOf('Human review required') !== -1;
    if (needsReview) {
      noticeEl.textContent =
        'Human review required: this task looks like a request for a final employment, credit, ' +
        'legal, medical, or financial decision. The response below is a draft only — a person ' +
        'must make and own the final decision.';
      noticeEl.hidden = false;
    } else {
      noticeEl.hidden = true;
    }

    renderAgents(result.agents);

    if (result.combinedAnswer) {
      combinedWrap.hidden = false;
      combinedEl.textContent = result.combinedAnswer;
      var contributors = [];
      (result.agents || []).forEach(function (a) {
        if (a.status && a.status.indexOf('completed') === 0 && contributors.indexOf(a.role) === -1) {
          contributors.push(a.role);
        }
      });
      var tools = (result.toolsUsed && result.toolsUsed.length)
        ? 'Tools used: ' + result.toolsUsed.join(', ') + '.'
        : 'Tools used: none (web search unavailable — no search provider configured).';
      attributionEl.textContent =
        'Contributed by: ' + (contributors.length ? contributors.join(', ') : 'none') + '. ' + tools;
    } else {
      combinedWrap.hidden = true;
    }

    renderProposals(result.promptProposals || []);
  }

  function renderProposals(proposals) {
    proposalsEl.innerHTML = '';
    if (!proposals || proposals.length === 0) {
      proposalsEl.innerHTML = '<p class="muted">No pending proposals.</p>';
      return;
    }
    proposals.forEach(function (p) {
      var div = document.createElement('div');
      div.className = 'proposal';
      div.innerHTML =
        '<div>' + escapeHtml(p.text || '') + '</div>' +
        '<code>ID ' + escapeHtml(p.id || '') + ' · status: ' + escapeHtml(p.status || 'pending') + ' · awaiting human review</code>';
      proposalsEl.appendChild(div);
    });
  }

  function loadProposals() {
    return fetch('/api/workspace/proposals', { method: 'GET' })
      .then(function (res) {
        if (!res.ok) throw new Error('Could not load proposals (HTTP ' + res.status + ').');
        return res.json();
      })
      .then(function (data) {
        renderProposals(data.proposals || data || []);
      })
      .catch(function (err) {
        proposalsEl.innerHTML = '<p class="error">' + escapeHtml(err.message) + '</p>';
      });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var task = taskInput.value.trim();
    if (!task) {
      showError('Please describe the task first.');
      taskInput.focus();
      return;
    }
    showError('');
    noticeEl.hidden = true;
    agentsEl.innerHTML = '';
    combinedWrap.hidden = true;
    setStatus('Running… you can stop this run at any time.', 'running');
    setRunning(true);

    var controller = new AbortController();
    currentController = controller;

    var payload = {
      task: task,
      kind: kindInput.value,
      ownerId: ownerId()
    };
    if (providerInput.value.trim()) payload.provider = providerInput.value.trim();
    if (modelInput.value.trim()) payload.model = modelInput.value.trim();

    fetch('/api/workspace/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    })
      .then(function (res) {
        if (!res.ok) throw new Error('Workspace run failed (HTTP ' + res.status + ').');
        return res.json();
      })
      .then(function (result) {
        renderResult(result);
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') {
          setStatus('Run cancelled by you. Partial results (if any) are shown above.', 'cancelled');
        } else {
          setStatus('Run failed.', 'idle');
          showError(err && err.message ? err.message : 'Workspace run failed.');
        }
      })
      .finally(function () {
        currentController = null;
        setRunning(false);
      });
  });

  stopBtn.addEventListener('click', function () {
    if (currentController) {
      currentController.abort();
      setStatus('Cancelling…', 'cancelled');
    }
  });

  refreshBtn.addEventListener('click', loadProposals);

  // Load any pending proposals on page open.
  loadProposals();
})();
