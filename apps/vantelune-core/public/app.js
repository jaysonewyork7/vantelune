/* Vantelune Core frontend — vanilla JS, no frameworks, no build step.
 *
 * Talks only to the backend API contract:
 *   GET  /api/health
 *   GET  /api/config            -> { providers: [{ id, status, model? }], limits: {...} }
 *   POST /api/chat              -> JSON { reply, provider, model, toolsUsed, conversationId } or SSE
 *   GET  /api/conversations, GET /api/conversations/:id
 *   DELETE /api/conversations/:id, DELETE /api/conversations
 *
 * No API keys are embedded here. Model output is never inserted as raw HTML.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    menuBtn: $('menu-btn'),
    sidebar: $('sidebar'),
    backdrop: $('sidebar-backdrop'),
    newChatBtn: $('new-chat-btn'),
    deleteAllBtn: $('delete-all-btn'),
    conversationList: $('conversation-list'),
    convoEmpty: $('convo-empty'),
    convoCount: $('convo-count'),
    sidebarProviderNote: $('sidebar-provider-note'),
    providerIndicator: $('provider-indicator'),
    providerIndicatorText: $('provider-indicator-text'),
    historyToggle: $('history-toggle'),
    historyNotice: $('history-notice'),
    providerNotice: $('provider-notice'),
    errorNotice: $('error-notice'),
    messageList: $('message-list'),
    emptyState: $('empty-state'),
    composerForm: $('composer-form'),
    composerInput: $('composer-input'),
    sendBtn: $('send-btn'),
    stopBtn: $('stop-btn'),
    providerSelect: $('provider-select'),
    modelStatus: $('model-status')
  };

  var state = {
    config: null,
    providers: [],
    selectedProviderId: '',
    selectedModel: '',
    messages: [],           // [{ role: 'user'|'assistant', content: string, toolsUsed?: string[] }]
    conversationId: null,
    saveHistory: false,     // default OFF
    loading: false,
    abortController: null,
    lastUserMessage: null,
    lastAssistantEl: null
  };

  /* ------------------------------------------------------------------ */
  /* Safe Markdown rendering.                                            */
  /* Escape HTML first, then translate a small Markdown subset into    */
  /* DOM nodes. Model output is NEVER passed to innerHTML.              */
  /* ------------------------------------------------------------------ */

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Inline formatting on already-escaped text: `code`, **bold**, *italic*,
  // and [text](https://...) links (http/https only, rel=noopener).
  function renderInline(escaped) {
    // Code spans first, so markup inside them is not interpreted.
    var codeSpans = [];
    var text = escaped.replace(/`([^`\n]+)`/g, function (_, code) {
      codeSpans.push(code);
      return '\u0000' + (codeSpans.length - 1) + '\u0000';
    });
    // Links: only http(s) URLs.
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function (_, label, url) {
      var safeUrl = escapeHtml(url);
      return '<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/\u0000(\d+)\u0000/g, function (_, i) {
      return '<code>' + codeSpans[Number(i)] + '</code>';
    });
    return text;
  }

  // Render a Markdown string into a container element using only safe DOM APIs.
  // We build HTML from escaped text only, then assign it — the string contains
  // no unescaped model content, only tags we generated from escaped input.
  function renderMarkdown(container, markdown) {
    container.textContent = '';
    var src = String(markdown || '').replace(/\r\n?/g, '\n');
    var lines = src.split('\n');
    var i = 0;
    var listEl = null;

    function closeList() { listEl = null; }

    function appendHtml(html) {
      closeList();
      var wrapper = document.createElement('div');
      wrapper.innerHTML = html; // html here is built ONLY from escapeHtml() output + our own tags
      while (wrapper.firstChild) container.appendChild(wrapper.firstChild);
    }

    while (i < lines.length) {
      var line = lines[i];

      // Fenced code block
      var fence = line.match(/^```(\w*)\s*$/);
      if (fence) {
        closeList();
        var lang = fence[1];
        var buf = [];
        i++;
        while (i < lines.length && !lines[i].match(/^```\s*$/)) { buf.push(lines[i]); i++; }
        i++; // skip closing fence
        var pre = document.createElement('pre');
        var code = document.createElement('code');
        if (lang) code.setAttribute('data-language', lang);
        code.textContent = buf.join('\n');
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }

      // Headings
      var heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        closeList();
        var level = heading[1].length;
        var h = document.createElement('h' + level);
        h.innerHTML = renderInline(escapeHtml(heading[2].trim()));
        container.appendChild(h);
        i++;
        continue;
      }

      // Blockquote
      if (/^&gt;/.test(escapeHtml(line)) || line.indexOf('> ') === 0 || line === '>') {
        closeList();
        var quoteText = line.replace(/^>\s?/, '');
        var bq = document.createElement('blockquote');
        bq.innerHTML = renderInline(escapeHtml(quoteText));
        container.appendChild(bq);
        i++;
        continue;
      }

      // Unordered list item
      var ulMatch = line.match(/^\s*[-*]\s+(.+)$/);
      if (ulMatch) {
        if (!listEl || listEl.tagName !== 'UL') {
          listEl = document.createElement('ul');
          container.appendChild(listEl);
        }
        var li = document.createElement('li');
        li.innerHTML = renderInline(escapeHtml(ulMatch[1]));
        listEl.appendChild(li);
        i++;
        continue;
      }

      // Ordered list item
      var olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
      if (olMatch) {
        if (!listEl || listEl.tagName !== 'OL') {
          listEl = document.createElement('ol');
          container.appendChild(listEl);
        }
        var oli = document.createElement('li');
        oli.innerHTML = renderInline(escapeHtml(olMatch[1]));
        listEl.appendChild(oli);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(line.trim())) {
        appendHtml('<hr>');
        i++;
        continue;
      }

      // Blank line: paragraph break
      if (line.trim() === '') { closeList(); i++; continue; }

      // Paragraph: gather consecutive non-blank, non-special lines
      closeList();
      var para = [line];
      i++;
      while (i < lines.length) {
        var next = lines[i];
        if (next.trim() === '') break;
        if (/^(#{1,4}\s|```|\s*[-*]\s+|\s*\d+[.)]\s+|>\s?|---+$)/.test(next)) break;
        para.push(next);
        i++;
      }
      var p = document.createElement('p');
      p.innerHTML = renderInline(escapeHtml(para.join('\n')));
      container.appendChild(p);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Notices                                                             */
  /* ------------------------------------------------------------------ */

  function showNotice(el, message) {
    el.hidden = false;
    el.textContent = '';
    var p = document.createElement('p');
    p.textContent = message;
    el.appendChild(p);
  }
  function hideNotice(el) { el.hidden = true; el.textContent = ''; }

  function friendlyError(status, fallback) {
    if (status === 400) return 'That request could not be understood. Please try rephrasing your message.';
    if (status === 429) return 'You have sent too many messages in a short time. Please wait a moment and try again.';
    if (status === 502 || status === 503) return 'The AI provider is unavailable right now. Please try again in a little while.';
    if (status === 0) return 'Could not reach the server. Check your connection and try again.';
    return fallback || 'Something went wrong. Please try again.';
  }

  /* ------------------------------------------------------------------ */
  /* Provider / config                                                   */
  /* ------------------------------------------------------------------ */

  function providerLabel(p) {
    if (!p) return 'No provider';
    return p.model ? p.id + ' · ' + p.model : p.id;
  }

  function setProviderIndicator() {
    var dot = els.providerIndicator.querySelector('.dot');
    if (!state.providers.length) {
      els.providerIndicatorText.textContent = 'No provider configured yet';
      if (dot) dot.classList.add('unavailable');
      els.sidebarProviderNote.textContent = 'Provider: no provider configured yet';
      return;
    }
    var selected = state.providers.find(function (p) { return p.id === state.selectedProviderId; }) || state.providers[0];
    var available = selected && selected.status && selected.status !== 'unavailable' && selected.status !== 'error';
    els.providerIndicatorText.textContent = providerLabel(selected) + (available ? '' : ' (unavailable)');
    if (dot) dot.classList.toggle('unavailable', !available);
    els.sidebarProviderNote.textContent = 'Provider: ' + providerLabel(selected);
  }

  function populateProviderSelect() {
    var select = els.providerSelect;
    select.textContent = '';
    if (!state.providers.length) {
      var opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No provider configured yet';
      select.appendChild(opt);
      select.disabled = true;
      return;
    }
    select.disabled = false;
    state.providers.forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.id;
      o.textContent = providerLabel(p) + (p.status && p.status !== 'ok' && p.status !== 'available' ? ' (' + p.status + ')' : '');
      if (p.model) o.setAttribute('data-model', p.model);
      select.appendChild(o);
    });
    if (!state.selectedProviderId || !state.providers.some(function (p) { return p.id === state.selectedProviderId; })) {
      state.selectedProviderId = state.providers[0].id;
      state.selectedModel = state.providers[0].model || '';
    }
    select.value = state.selectedProviderId;
    setProviderIndicator();
  }

  async function loadConfig() {
    try {
      var res = await fetch('/api/config');
      if (!res.ok) throw new Error('config HTTP ' + res.status);
      var data = await res.json();
      state.config = data;
      state.providers = Array.isArray(data.providers) ? data.providers : [];
      populateProviderSelect();
      if (!state.providers.length) {
        showNotice(els.providerNotice, 'No AI provider is configured yet. You can still type a message, but sending will fail until a provider is set up.');
      }
    } catch (err) {
      state.providers = [];
      populateProviderSelect();
      showNotice(els.providerNotice, 'Could not load provider settings. The chat may not work until the server is reachable.');
    }
  }

  function onProviderChange() {
    var select = els.providerSelect;
    var prevId = state.selectedProviderId;
    var chosen = state.providers.find(function (p) { return p.id === select.value; });
    if (!chosen) return;
    state.selectedProviderId = chosen.id;
    state.selectedModel = chosen.model || '';
    setProviderIndicator();
    if (prevId && prevId !== chosen.id) {
      showNotice(els.providerNotice,
        'Your prompt will be sent to ' + providerLabel(chosen) +
        '. Changing provider changes where your data is sent.');
    }
    if (chosen.status && chosen.status !== 'ok' && chosen.status !== 'available') {
      showNotice(els.providerNotice,
        'Your prompt will be sent to ' + providerLabel(chosen) +
        '. Changing provider changes where your data is sent. Note: this provider is currently reported as ' + chosen.status + '.');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Conversations                                                       */
  /* ------------------------------------------------------------------ */

  function conversationTitle(c) {
    if (c.title) return c.title;
    if (Array.isArray(c.messages) && c.messages.length) {
      var first = c.messages.find(function (m) { return m.role === 'user'; });
      if (first && first.content) return String(first.content).slice(0, 60);
    }
    return 'Conversation ' + (c.id ? String(c.id).slice(0, 8) : '');
  }

  function renderConversationList(list) {
    var ul = els.conversationList;
    ul.textContent = '';
    var items = Array.isArray(list) ? list : [];
    els.convoEmpty.hidden = items.length > 0;
    els.convoCount.textContent = items.length ? 'Conversations (' + items.length + ')' : 'Conversations';
    els.deleteAllBtn.disabled = items.length === 0;
    items.forEach(function (c) {
      var li = document.createElement('li');
      var row = document.createElement('div');
      row.className = 'convo-item' + (state.conversationId && String(c.id) === String(state.conversationId) ? ' active' : '');
      var openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'convo-open';
      openBtn.textContent = conversationTitle(c);
      openBtn.setAttribute('aria-label', 'Open conversation: ' + conversationTitle(c));
      openBtn.addEventListener('click', function () { openConversation(c.id); });
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'convo-delete';
      delBtn.textContent = '✕';
      delBtn.setAttribute('aria-label', 'Delete conversation: ' + conversationTitle(c));
      delBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        deleteConversation(c.id, conversationTitle(c));
      });
      row.appendChild(openBtn);
      row.appendChild(delBtn);
      li.appendChild(row);
      ul.appendChild(li);
    });
  }

  async function loadConversations() {
    try {
      var res = await fetch('/api/conversations');
      if (!res.ok) { renderConversationList([]); return; }
      var data = await res.json();
      var list = Array.isArray(data) ? data : (data.conversations || []);
      renderConversationList(list);
    } catch (err) {
      // Backend may not be running yet, or history may be off.
      renderConversationList([]);
    }
  }

  async function openConversation(id) {
    hideNotice(els.errorNotice);
    try {
      var res = await fetch('/api/conversations/' + encodeURIComponent(id));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var convo = data.conversation || data;
      state.conversationId = convo.id || id;
      state.messages = Array.isArray(convo.messages) ? convo.messages.map(function (m) {
        return { role: m.role, content: m.content, toolsUsed: m.toolsUsed };
      }) : [];
      renderAllMessages();
      closeSidebar();
      els.composerInput.focus();
    } catch (err) {
      showNotice(els.errorNotice, 'Could not open that conversation. ' + friendlyError(0));
    }
  }

  async function deleteConversation(id, title) {
    if (!window.confirm('Delete this conversation?\n\n"' + title + '"\n\nThis cannot be undone.')) return;
    try {
      var res = await fetch('/api/conversations/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (String(state.conversationId) === String(id)) startNewChat();
      await loadConversations();
    } catch (err) {
      showNotice(els.errorNotice, 'Could not delete that conversation. Please try again.');
    }
  }

  async function deleteAllConversations() {
    if (!window.confirm('Delete ALL conversations?\n\nThis removes every saved conversation on this device. This cannot be undone.')) return;
    try {
      var res = await fetch('/api/conversations', { method: 'DELETE' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      startNewChat();
      await loadConversations();
    } catch (err) {
      showNotice(els.errorNotice, 'Could not delete all conversations. Please try again.');
    }
  }

  function startNewChat() {
    state.conversationId = null;
    state.messages = [];
    state.lastUserMessage = null;
    hideNotice(els.errorNotice);
    renderAllMessages();
    els.composerInput.focus();
  }

  /* ------------------------------------------------------------------ */
  /* Message rendering                                                   */
  /* ------------------------------------------------------------------ */

  function makeMessageEl(msg) {
    var article = document.createElement('div');
    article.className = 'message ' + msg.role;
    var avatar = document.createElement('div');
    avatar.className = 'avatar ' + msg.role;
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = msg.role === 'user' ? 'You' : 'N';
    var body = document.createElement('div');
    body.className = 'message-body';
    var roleEl = document.createElement('p');
    roleEl.className = 'message-role';
    roleEl.textContent = msg.role === 'user' ? 'You' : 'Vantelune Core';
    var content = document.createElement('div');
    content.className = 'message-content';
    renderMarkdown(content, msg.content);
    body.appendChild(roleEl);
    body.appendChild(content);

    if (msg.role === 'assistant') {
      var actions = document.createElement('div');
      actions.className = 'message-actions';

      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'icon-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.setAttribute('aria-label', 'Copy assistant message');
      copyBtn.addEventListener('click', function () { copyText(msg.content, copyBtn); });

      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'icon-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.setAttribute('aria-label', 'Retry last message');
      retryBtn.addEventListener('click', function () { retryLast(); });

      var tools = document.createElement('span');
      tools.className = 'tools-used';
      var used = Array.isArray(msg.toolsUsed) ? msg.toolsUsed : [];
      tools.textContent = used.length ? 'Tools used: ' + used.join(', ') : 'Tools used: none';

      actions.appendChild(copyBtn);
      actions.appendChild(retryBtn);
      actions.appendChild(tools);
      body.appendChild(actions);
    }

    article.appendChild(avatar);
    article.appendChild(body);
    return article;
  }

  function renderAllMessages() {
    els.messageList.textContent = '';
    if (!state.messages.length) {
      els.messageList.appendChild(els.emptyState);
      els.emptyState.hidden = false;
      return;
    }
    els.emptyState.hidden = true;
    state.messages.forEach(function (m) {
      els.messageList.appendChild(makeMessageEl(m));
    });
    scrollToBottom();
  }

  function scrollToBottom() {
    els.messageList.scrollTop = els.messageList.scrollHeight;
  }

  function copyText(text, btn) {
    function done() {
      if (!btn) return;
      var original = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = original; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else {
      fallbackCopy(text);
      done();
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* clipboard unavailable */ }
    document.body.removeChild(ta);
  }

  function showTypingIndicator() {
    var article = document.createElement('div');
    article.className = 'message assistant';
    article.id = 'typing-indicator';
    var avatar = document.createElement('div');
    avatar.className = 'avatar assistant';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = 'N';
    var body = document.createElement('div');
    body.className = 'message-body';
    var roleEl = document.createElement('p');
    roleEl.className = 'message-role';
    roleEl.textContent = 'Vantelune Core';
    var content = document.createElement('div');
    content.className = 'message-content';
    content.setAttribute('aria-label', 'Vantelune Core is thinking');
    var typing = document.createElement('span');
    typing.className = 'typing';
    typing.setAttribute('aria-hidden', 'true');
    typing.innerHTML = '<span></span><span></span><span></span>';
    content.appendChild(typing);
    body.appendChild(roleEl);
    body.appendChild(content);
    article.appendChild(avatar);
    article.appendChild(body);
    els.messageList.appendChild(article);
    scrollToBottom();
    return article;
  }

  function removeTypingIndicator() {
    var t = $('typing-indicator');
    if (t && t.parentNode) t.parentNode.removeChild(t);
  }

  /* ------------------------------------------------------------------ */
  /* Sending                                                             */
  /* ------------------------------------------------------------------ */

  function setLoading(isLoading) {
    state.loading = isLoading;
    els.sendBtn.disabled = isLoading;
    els.composerInput.disabled = isLoading;
    els.stopBtn.hidden = !isLoading;
    els.modelStatus.textContent = isLoading ? 'Thinking…' : '';
  }

  function stopSending() {
    if (state.abortController) state.abortController.abort();
  }

  function retryLast() {
    if (state.loading) return;
    if (!state.lastUserMessage) {
      showNotice(els.errorNotice, 'Nothing to retry yet — send a message first.');
      return;
    }
    // Remove the last assistant reply (if any) and re-send the last user message.
    var lastIdx = state.messages.length - 1;
    if (lastIdx >= 0 && state.messages[lastIdx].role === 'assistant') {
      state.messages.splice(lastIdx, 1);
    }
    hideNotice(els.errorNotice);
    renderAllMessages();
    sendChat(state.lastUserMessage);
  }

  async function sendChat(text) {
    var content = (text || '').trim();
    if (!content || state.loading) return;

    hideNotice(els.errorNotice);
    els.emptyState.hidden = true;
    state.lastUserMessage = content;

    // Add the user message to the visible thread.
    state.messages.push({ role: 'user', content: content });
    renderAllMessages();
    els.composerInput.value = '';
    setLoading(true);
    var typingEl = showTypingIndicator();

    var controller = new AbortController();
    state.abortController = controller;

    var body = {
      messages: state.messages.map(function (m) { return { role: m.role, content: m.content }; }),
      saveHistory: state.saveHistory,
      stream: true
    };
    if (state.conversationId) body.conversationId = state.conversationId;
    if (state.selectedProviderId) body.provider = state.selectedProviderId;
    if (state.selectedModel) body.model = state.selectedModel;

    try {
      var res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!res.ok) {
        removeTypingIndicator();
        var msg = friendlyError(res.status);
        state.messages.push({ role: 'assistant', content: msg, toolsUsed: [], _isError: true });
        renderAllMessages();
        showNotice(els.errorNotice, msg + ' You can edit your message and try again, or use Retry.');
        setLoading(false);
        return;
      }

      var contentType = (res.headers.get('content-type') || '').toLowerCase();
      var isStream = contentType.indexOf('text/event-stream') !== -1 ||
        contentType.indexOf('text/plain') !== -1;

      if (isStream && res.body && window.ReadableStream) {
        await readStream(res, typingEl);
      } else {
        // Non-streaming JSON fallback.
        var data = await res.json();
        removeTypingIndicator();
        applyChatResponse(data);
      }
    } catch (err) {
      removeTypingIndicator();
      if (err && err.name === 'AbortError') {
        // User pressed Stop: keep whatever partial reply (if any) is on screen.
        var partial = state.messages[state.messages.length - 1];
        if (!partial || partial.role !== 'assistant' || !partial.content) {
          state.messages.push({ role: 'assistant', content: 'Stopped. No reply was received.', toolsUsed: [] });
        }
        renderAllMessages();
      } else {
        var netMsg = friendlyError(0);
        state.messages.push({ role: 'assistant', content: netMsg, toolsUsed: [], _isError: true });
        renderAllMessages();
        showNotice(els.errorNotice, netMsg);
      }
    } finally {
      setLoading(false);
      state.abortController = null;
      els.composerInput.focus();
    }
  }

  // Read an SSE / plain-text stream and update the assistant message live.
  async function readStream(res, typingEl) {
    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buffer = '';
    var fullText = '';
    var meta = { provider: null, model: null, toolsUsed: null, conversationId: null };
    var assistantEl = null;
    var assistantContentEl = null;

    function ensureAssistantEl() {
      if (assistantEl) return;
      if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
      var article = document.createElement('div');
      article.className = 'message assistant';
      var avatar = document.createElement('div');
      avatar.className = 'avatar assistant';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = 'N';
      var bodyEl = document.createElement('div');
      bodyEl.className = 'message-body';
      var roleEl = document.createElement('p');
      roleEl.className = 'message-role';
      roleEl.textContent = 'Vantelune Core';
      assistantContentEl = document.createElement('div');
      assistantContentEl.className = 'message-content';
      bodyEl.appendChild(roleEl);
      bodyEl.appendChild(assistantContentEl);
      article.appendChild(avatar);
      article.appendChild(bodyEl);
      els.messageList.appendChild(article);
      assistantEl = article;
      state.lastAssistantEl = article;
    }

    function appendChunk(chunk) {
      fullText += chunk;
      ensureAssistantEl();
      renderMarkdown(assistantContentEl, fullText);
      scrollToBottom();
    }

    function handlePayload(payloadText) {
      if (!payloadText || payloadText === '[DONE]') return;
      try {
        var obj = JSON.parse(payloadText);
        if (typeof obj.reply === 'string') appendChunk(obj.reply);
        else if (typeof obj.delta === 'string') appendChunk(obj.delta);
        else if (typeof obj.text === 'string') appendChunk(obj.text);
        else if (typeof obj.content === 'string') appendChunk(obj.content);
        if (obj.provider) meta.provider = obj.provider;
        if (obj.model) meta.model = obj.model;
        if (obj.toolsUsed) meta.toolsUsed = obj.toolsUsed;
        if (obj.conversationId) meta.conversationId = obj.conversationId;
        if (typeof obj.done !== 'undefined' && obj.done && obj.reply) { /* already appended */ }
      } catch (e) {
        // Not JSON — treat the raw line as text.
        appendChunk(payloadText);
      }
    }

    try {
      while (true) {
        var result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        var lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(function (line) {
          var trimmed = line.trim();
          if (!trimmed) return;
          if (trimmed.indexOf('data:') === 0) {
            handlePayload(trimmed.slice(5).trim());
          } else if (trimmed.indexOf('event:') === 0) {
            // Event line — ignore; the following data line carries the payload.
          } else {
            handlePayload(trimmed);
          }
        });
      }
      if (buffer.trim()) {
        var tail = buffer.trim();
        if (tail.indexOf('data:') === 0) handlePayload(tail.slice(5).trim());
        else handlePayload(tail);
      }
    } finally {
      try { reader.releaseLock(); } catch (e) { /* ignore */ }
    }

    // Finalise: replace the live element with the standard rendered message.
    if (assistantEl && assistantEl.parentNode) assistantEl.parentNode.removeChild(assistantEl);
    if (fullText) {
      state.messages.push({
        role: 'assistant',
        content: fullText,
        toolsUsed: Array.isArray(meta.toolsUsed) ? meta.toolsUsed : []
      });
      if (meta.conversationId) state.conversationId = meta.conversationId;
      if (meta.provider) updateProviderFromResponse(meta.provider, meta.model);
    } else {
      state.messages.push({ role: 'assistant', content: 'No reply was received. Please try again.', toolsUsed: [], _isError: true });
    }
    renderAllMessages();
    if (state.saveHistory) loadConversations();
  }

  function applyChatResponse(data) {
    if (!data || typeof data.reply !== 'string') {
      state.messages.push({ role: 'assistant', content: 'The server returned an unexpected response. Please try again.', toolsUsed: [], _isError: true });
      renderAllMessages();
      return;
    }
    state.messages.push({
      role: 'assistant',
      content: data.reply,
      toolsUsed: Array.isArray(data.toolsUsed) ? data.toolsUsed : []
    });
    if (data.conversationId) state.conversationId = data.conversationId;
    if (data.provider) updateProviderFromResponse(data.provider, data.model);
    renderAllMessages();
    if (state.saveHistory) loadConversations();
  }

  function updateProviderFromResponse(provider, model) {
    var label = model ? provider + ' · ' + model : provider;
    els.providerIndicatorText.textContent = label;
    els.sidebarProviderNote.textContent = 'Provider: ' + label;
  }

  /* ------------------------------------------------------------------ */
  /* History opt-in                                                       */
  /* ------------------------------------------------------------------ */

  function onHistoryToggle() {
    state.saveHistory = els.historyToggle.checked;
    els.historyNotice.hidden = state.saveHistory;
    if (state.saveHistory) {
      // Once opted in, refresh the list so saved chats appear.
      loadConversations();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Sidebar (mobile drawer)                                             */
  /* ------------------------------------------------------------------ */

  function openSidebar() {
    els.sidebar.classList.add('open');
    els.backdrop.classList.add('visible');
    els.menuBtn.setAttribute('aria-expanded', 'true');
  }
  function closeSidebar() {
    els.sidebar.classList.remove('open');
    els.backdrop.classList.remove('visible');
    els.menuBtn.setAttribute('aria-expanded', 'false');
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                              */
  /* ------------------------------------------------------------------ */

  els.composerForm.addEventListener('submit', function (e) {
    e.preventDefault();
    sendChat(els.composerInput.value);
  });

  els.composerInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat(els.composerInput.value);
    } else if (e.key === 'Escape' && state.loading) {
      e.preventDefault();
      stopSending();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.loading) stopSending();
    if (e.key === 'Escape') closeSidebar();
  });

  els.stopBtn.addEventListener('click', stopSending);
  els.newChatBtn.addEventListener('click', function () { startNewChat(); closeSidebar(); });
  els.deleteAllBtn.addEventListener('click', deleteAllConversations);
  els.historyToggle.addEventListener('change', onHistoryToggle);
  els.providerSelect.addEventListener('change', onProviderChange);
  els.menuBtn.addEventListener('click', function () {
    if (els.sidebar.classList.contains('open')) closeSidebar(); else openSidebar();
  });
  els.backdrop.addEventListener('click', closeSidebar);

  // Health check (best effort — the chat UI degrades gracefully without it).
  fetch('/api/health').catch(function () { /* server not reachable yet */ });

  loadConfig();
  loadConversations();
  els.composerInput.focus();
})();
