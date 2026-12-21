package ai.moonbase.vantelune

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.text.InputType
import android.util.Base64
import android.view.ViewGroup
import android.widget.*
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Vantelune Android v0.5.0 — Founder Command Centre (Kotlin Views).
 * 8 destinations: HOME / MUSE / WORKFORCE / MISSIONS / EVIDENCE / HANDOFF /
 * APPROVALS / SYSTEM (connection wizard + per-endpoint diagnostics).
 * Honest data only: roster states are NOT LIVE unless a backend supplies them;
 * company metrics show recorded honest zeros; no fake AI replies or activity;
 * missions fetch /api/health + /api/tasks with labelled demo fallback;
 * approvals persist in a local audit log and execute nothing.
 * Token encrypted with Android Keystore AES-GCM; no hardcoded secrets.
 */
class MainActivity : Activity() {

    data class Mission(
        val id: String, val title: String, val owner: String,
        val consequential: String?, var status: String,
        val evidence: List<String>, val handoff: String
    )
    data class Agent(val id: String, val name: String, val role: String)

    private val roster = listOf(
        Agent("MB-01", "Northlight Coordinator", "Staff lead / coordination"),
        Agent("MB-02", "Northlight Researcher", "Source checking / research"),
        Agent("MB-03", "Northlight Drafter", "Drafts for Founder review"),
        Agent("MB-04", "Northlight Planner", "Goals into gated steps"),
        Agent("MB-05", "Northlight Support", "Support reply drafts"),
        Agent("MB-06", "Northlight Meeting Notes", "Decision summaries"),
        Agent("MB-07", "Northlight Analyst", "Read-only analysis / metrics"),
        Agent("MB-08", "Goal Orchestrator", "Personal goals coordination"),
        Agent("MB-09", "Health & Wellbeing", "Sleep / movement / stress"),
        Agent("MB-10", "Relationships", "Communication specialist"),
        Agent("MB-11", "Finance", "Budgeting / runway"),
        Agent("MB-12", "Career", "CTO trajectory"),
        Agent("MB-13", "Interests", "Meaning / build-in-public"),
        Agent("MB-14", "Productivity", "Systems / focus"),
        Agent("MB-15", "Something Else", "Dynamic custom specialist route"),
        Agent("MB-16", "Muse CEO", "Leads the 18-agent staff"),
        Agent("MB-17", "Board Chair & Governance", "Governance / independent gate"),
        Agent("MB-18", "Board Growth & Market Cap", "Growth strategy")
    )

    private val demoMissions = listOf(
        Mission("DEMO-001", "First mission: evidence before done", "vantelune-core-coordinator",
            null, "CLAIMED — awaiting Critic",
            listOf("mission created by owner", "completion without evidence refused (400)",
                "completion with evidence accepted as CLAIMED", "consequential action blocked by guard (403)"),
            "Handoff DEMO-001\nExecutor: any agent\nTask: run first mission, attach evidence, stop before consequential actions.\nReturn: replay log + evidence for Critic."),
        Mission("DEMO-002", "Publish release notes (consequential)", "mb-18-growth",
            "Public post — requires Founder approval", "PENDING APPROVAL",
            listOf("draft prepared", "guard paused before publishing"),
            "Handoff DEMO-002\nTask: publish only after Founder approval.\nReturn: post URL + read-back proof."),
        Mission("DEMO-003", "Charge first customer (consequential)", "mb-11-finance",
            "Stripe charge — requires Founder approval", "PENDING APPROVAL",
            listOf("price sheet drafted", "guard paused before charging"),
            "Handoff DEMO-003\nTask: charge only after Founder approval + verified first user.\nReturn: receipt id (never card data).")
    )
    private var missions: List<Mission> = demoMissions
    private var liveMode = false
    private var liveAgents: List<String> = emptyList()
    private var backendApprovals: String? = null
    private var connectionState = "Not connected — demo mode"
    private var diagnostics: List<String> = emptyList()
    private var missionQuery = ""
    private lateinit var content: LinearLayout
    private lateinit var statusLine: TextView
    private lateinit var tabBar: LinearLayout
    private var currentTab = "HOME"
    private val tabs = listOf("HOME", "MUSE", "WORKFORCE", "MISSIONS", "EVIDENCE", "HANDOFF", "APPROVALS", "SYSTEM")

    companion object {
        private val BG = Color.rgb(13, 10, 28)
        private val CARD = Color.rgb(32, 24, 58)
        private val CARD2 = Color.rgb(42, 32, 74)
        private val ACCENT = Color.rgb(139, 92, 246)
        private val GOLD = Color.rgb(212, 175, 55)
        private val TEXT = Color.rgb(243, 240, 255)
        private val MUTED = Color.rgb(183, 176, 214)
        private val WARN = Color.rgb(255, 193, 7)
        private val GREEN = Color.rgb(76, 217, 130)
        private const val KEY_ALIAS = "vantelune_device_token"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(32, 48, 32, 24); setBackgroundColor(BG)
        }
        val header = card(CARD2)
        header.addView(text("🌙 VANTELUNE", 28f, true, GOLD))
        header.addView(text("Founder Command Centre v0.5.0 · Moon Base AI", 13f, false, MUTED))
        header.addView(text("Evidence before done · Founder approval before consequential actions", 12f, false, MUTED))
        statusLine = text(connectionState, 13f, true, WARN)
        header.addView(statusLine)
        root.addView(header)
        // Horizontally scrollable tab bar: no wrapping / overlap on narrow screens.
        val tabScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        tabBar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val shortLabels = mapOf("HOME" to "⌂ Home", "MUSE" to "✦ Muse", "WORKFORCE" to "👥 Team",
            "MISSIONS" to "◎ Tasks", "EVIDENCE" to "✓ Proof", "HANDOFF" to "⇄ Handoff",
            "APPROVALS" to "⚑ Approve", "SYSTEM" to "⚙ Connect")
        tabs.forEach { name ->
            tabBar.addView(Button(this).apply {
                text = shortLabels[name] ?: name; tag = name; textSize = 12f; setTextColor(TEXT); isAllCaps = false
                minWidth = 0; minimumWidth = 0
                background = rounded(if (name == currentTab) ACCENT else CARD, 20f)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(4, 12, 4, 12) }
                setPadding(20, 10, 20, 10)
                setOnClickListener { currentTab = name; refreshTabs(); show(name) }
            })
        }
        tabScroll.addView(tabBar)
        root.addView(tabScroll)
        val scroll = ScrollView(this)
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content)
        root.addView(scroll, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        show("HOME")
        if (prefs().getString("server_url", "").orEmpty().isNotBlank()) connect(silent = true)
    }

    private fun refreshTabs() {
        for (i in 0 until tabBar.childCount) {
            val b = tabBar.getChildAt(i) as Button
            b.background = rounded(if (b.tag?.toString() == currentTab) ACCENT else CARD, 20f)
        }
    }
    private fun prefs() = getSharedPreferences("companion", MODE_PRIVATE)
    private fun rounded(color: Int, radius: Float) = GradientDrawable().apply {
        setColor(color); cornerRadius = radius
        setStroke(2, Color.rgb(70, 55, 120))
    }
    private fun text(s: String, size: Float, bold: Boolean, color: Int = TEXT) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); setPadding(0, 6, 0, 6)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }
    private fun card(bg: Int = CARD): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; setPadding(28, 18, 28, 18)
        background = rounded(bg, 24f)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { setMargins(0, 10, 0, 10) }
    }
    private fun actionButton(label: String, gold: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false
        setTextColor(if (gold) Color.rgb(26, 20, 5) else Color.WHITE)
        background = rounded(if (gold) GOLD else ACCENT, 18f)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { setMargins(0, 10, 14, 6) }
        setPadding(30, 12, 30, 12)
        setOnClickListener { onClick() }
    }
    private fun modeLabel() = if (liveMode) "LIVE server data" else "SEEDED DEMO DATA — not real missions"
    private fun pendingCount() = missions.count { it.status.contains("PENDING APPROVAL") }
    private fun navTo(tab: String) { currentTab = tab; refreshTabs(); show(tab) }
    private fun inputField(hintText: String, initial: String = "", password: Boolean = false) = EditText(this).apply {
        hint = hintText; setText(initial); setTextColor(TEXT); setHintTextColor(MUTED)
        if (password) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        background = rounded(CARD, 18f); setPadding(24, 18, 24, 18)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { setMargins(0, 8, 0, 8) }
    }
    private fun savedServer() = prefs().getString("server_url", "").orEmpty().trim().trimEnd('/')

    private fun show(tab: String) {
        content.removeAllViews()
        when (tab) {
            "HOME" -> showHome(); "MUSE" -> showMuse(); "WORKFORCE" -> showWorkforce()
            "MISSIONS" -> showMissions(); "EVIDENCE" -> showEvidence()
            "HANDOFF" -> showHandoff(); "APPROVALS" -> showApprovals(); else -> showSystem()
        }
    }

    private fun showHome() {
        val setup = card(if (liveMode) CARD else CARD2)
        if (liveMode) {
            setup.addView(text("● Connected to your Vantelune backend", 17f, true, GREEN))
            setup.addView(text("$connectionState\nMissions, workforce and approvals below come from your server records.", 13f, false, MUTED))
            setup.addView(actionButton("Run diagnostics") { navTo("SYSTEM") })
        } else {
            setup.addView(text("⚠ Demo mode — connect your backend", 17f, true, WARN))
            setup.addView(text(
                if (savedServer().isBlank())
                    "No server URL is saved yet, so this phone cannot reach Vantelune Core. Demo missions are labelled and are not real company activity. The 2-minute wizard checks your URL, token and every endpoint."
                else
                    "Saved server: ${savedServer()}\nLast result: $connectionState\nRun diagnostics to see exactly which endpoint failed and why.",
                13f, false, MUTED))
            setup.addView(actionButton("Open connection wizard", true) { navTo("SYSTEM") })
        }
        content.addView(setup)
        content.addView(text("Company health — honest numbers", 20f, true, GOLD))
        val c = card()
        c.addView(text("GitHub stars: 1  ·  Outside users: 0", 16f, true))
        c.addView(text("Paying customers: 0  ·  Revenue: $0", 16f, true))
        c.addView(text("Recorded state, not live telemetry. A star is a signal, not a user.", 13f, false, MUTED))
        content.addView(c)
        val c2 = card(CARD2)
        c2.addView(text("Needs your attention", 17f, true))
        c2.addView(text("Pending Founder approvals: ${pendingCount()} (${modeLabel()})", 14f, false, MUTED))
        c2.addView(text("Missions shown: ${missions.size} · Backend: $connectionState", 14f, false, MUTED))
        c2.addView(text("Next priority: first outside user completes one real mission, then repeats.", 14f, true, WARN))
        content.addView(c2)
        val c3 = card()
        c3.addView(text("What is Muse doing?", 17f, true))
        c3.addView(text("Agent activity is NOT LIVE in this app until a backend supplies real execution records. No fake activity is shown. Open WORKFORCE for the 18-agent roster, MUSE to draft a command locally.", 14f, false, MUTED))
        content.addView(c3)
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(actionButton("Approvals", true) { navTo("APPROVALS") })
        row.addView(actionButton("Missions") { navTo("MISSIONS") })
        row.addView(actionButton("Handoff") { navTo("HANDOFF") })
        content.addView(row)
        val lastDiag = prefs().getString("last_diagnostics", "").orEmpty()
        if (lastDiag.isNotBlank()) {
            val dc = card()
            dc.addView(text("Last connection diagnostics", 16f, true))
            dc.addView(text(lastDiag, 13f, false, MUTED))
            content.addView(dc)
        }
    }

    private fun showMuse() {
        content.addView(text("Muse — CEO command", 20f, true, GOLD))
        content.addView(text("With a server URL saved (SYSTEM), Send posts to backend POST /api/command and records a real mission proposal. Without a server it is a LOCAL draft only — no fake AI replies. Proposal ≠ execution: owner, evidence and Critic still required.", 13f, false, WARN))
        val input = EditText(this).apply {
            hint = "Founder instruction, e.g. Draft the launch post and verify links"
            setTextColor(TEXT); setHintTextColor(MUTED); minLines = 2
            background = rounded(CARD, 18f); setPadding(24, 18, 24, 18)
        }
        content.addView(input)
        val out = text("", 14f, false, MUTED)
        content.addView(actionButton("Create mission draft", true) {
            val cmd = input.text.toString().trim()
            if (cmd.isBlank()) { Toast.makeText(this, "Type an instruction first", Toast.LENGTH_SHORT).show() }
            else {
                val owner = suggestOwner(cmd)
                val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date())
                val draft = "MISSION DRAFT (local, $stamp)\nInstruction: $cmd\nSuggested owner: $owner\nEvidence required: deliverable + test/read-back proof\nCritic: independent verification before VERIFIED\nGuard: money / publishing / deployment / credentials stop for Founder approval"
                val prev = prefs().getString("mission_drafts", "").orEmpty()
                prefs().edit().putString("mission_drafts", (draft + "\n---\n" + prev).take(8000)).apply()
                out.text = draft
            }
        })
        content.addView(out)
        content.addView(actionButton("Send to Muse backend") {
            val cmd = input.text.toString().trim()
            val base = prefs().getString("server_url", "").orEmpty().trim().trimEnd('/')
            when {
                cmd.isBlank() -> Toast.makeText(this, "Type an instruction first", Toast.LENGTH_SHORT).show()
                base.isBlank() -> Toast.makeText(this, "No server URL — local draft only (SYSTEM tab)", Toast.LENGTH_LONG).show()
                else -> Thread {
                    try {
                        val resp = JSONObject(postJson("$base/api/command",
                            JSONObject().put("command", cmd).toString()))
                        val msg = "BACKEND /api/command → kind=${resp.optString("kind")} " +
                            "task=${resp.optJSONObject("task")?.optString("id") ?: resp.optString("question")}" +
                            "\nProposal recorded on backend; execution still needs owner + evidence + Critic."
                        runOnUiThread { out.text = msg }
                    } catch (e: Exception) {
                        runOnUiThread { out.text = friendlyError("/api/command", e) + "\nNothing was sent. Local draft still available; run diagnostics in ⚙ Connect." }
                    }
                }.start()
            }
        })
        content.addView(actionButton("Copy draft") {
            if (out.text.isNotBlank()) {
                val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("mission-draft", out.text.toString()))
                Toast.makeText(this, "Draft copied", Toast.LENGTH_SHORT).show()
            }
        })
        val saved = prefs().getString("mission_drafts", "").orEmpty()
        if (saved.isNotBlank()) {
            content.addView(text("Saved local drafts", 16f, true))
            content.addView(text(saved, 13f, false, MUTED))
        }
    }

    private fun suggestOwner(cmd: String): String {
        val s = cmd.lowercase(Locale.US)
        return when {
            listOf("money", "price", "stripe", "charge", "budget", "revenue").any { s.contains(it) } -> "MB-11 Finance (Founder approval before any charge)"
            listOf("post", "publish", "growth", "marketing", "star", "launch").any { s.contains(it) } -> "MB-18 Board Growth (Founder approval before publishing)"
            listOf("research", "check", "verify source", "market").any { s.contains(it) } -> "MB-02 Researcher"
            listOf("write", "draft", "readme", "document").any { s.contains(it) } -> "MB-03 Drafter"
            listOf("plan", "roadmap", "steps").any { s.contains(it) } -> "MB-04 Planner"
            listOf("support", "reply", "customer").any { s.contains(it) } -> "MB-05 Support"
            listOf("governance", "gate", "approve", "risk").any { s.contains(it) } -> "MB-17 Board Chair & Governance"
            else -> "MB-16 Muse CEO to delegate"
        }
    }

    private fun showWorkforce() {
        content.addView(text("AI Workforce — 18 agents", 20f, true, GOLD))
        if (liveMode && liveAgents.isNotEmpty()) {
            content.addView(text("LIVE backend roster (/api/agents) — states from backend records only.", 13f, true, GREEN))
            liveAgents.forEach { line -> val c = card(); c.addView(text(line, 14f, false, MUTED)); content.addView(c) }
            return
        }
        content.addView(text("Roster is real. Live state is NOT LIVE: no backend execution feed is connected, so every agent shows state unknown. Working/idle is never fabricated.", 13f, false, WARN))
        roster.forEach { a ->
            val c = card()
            c.addView(text("${a.id} · ${a.name}", 16f, true))
            c.addView(text("${a.role}\nState: UNKNOWN — not live · Current mission: not supplied by backend", 13f, false, MUTED))
            content.addView(c)
        }
    }

    private fun showMissions() {
        content.addView(text("Missions · ${modeLabel()}", 20f, true, GOLD))
        if (!liveMode) content.addView(text("Offline/demo: connect in ⚙ Connect for real missions. Demo rows never count as company activity.", 13f, true, WARN))
        val search = inputField("Search title, owner, status or id", missionQuery)
        content.addView(search)
        val srow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        srow.addView(actionButton("Search", true) { missionQuery = search.text.toString().trim(); show("MISSIONS") })
        srow.addView(actionButton("Clear") { missionQuery = ""; show("MISSIONS") })
        srow.addView(actionButton("↻ Refresh") {
            if (savedServer().isBlank()) navTo("SYSTEM") else connect(silent = false)
        })
        content.addView(srow)
        val shown = if (missionQuery.isBlank()) missions else missions.filter {
            listOf(it.id, it.title, it.owner, it.status).any { f -> f.contains(missionQuery, true) }
        }
        content.addView(text("Showing ${shown.size} of ${missions.size} · Pending approval: ${pendingCount()}", 13f, false, MUTED))
        if (shown.isEmpty()) content.addView(text(
            if (missions.isEmpty()) "No missions returned by server. Create one from ✦ Muse, or check diagnostics in ⚙ Connect."
            else "No mission matches “$missionQuery”. Clear the search to see all.", 14f, false, MUTED))
        shown.forEach { m ->
            val c = card()
            c.addView(text("${m.id} · ${m.title}", 16f, true))
            c.addView(text("Owner: ${m.owner}\nStatus: ${m.status}", 14f, false, MUTED))
            m.consequential?.let { c.addView(text("⚠ $it", 14f, true, WARN)) }
            c.addView(actionButton("Copy handoff") {
                val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("handoff", m.handoff))
                Toast.makeText(this, "Copied ${m.id} packet", Toast.LENGTH_SHORT).show()
            })
            content.addView(c)
        }
    }

    private fun showEvidence() {
        content.addView(text("Evidence & Critic · ${modeLabel()}", 20f, true, GOLD))
        content.addView(text("CLAIMED ≠ VERIFIED. Completion counts only after independent Critic verification against evidence.", 13f, true, WARN))
        val withEv = missions.count { it.evidence.isNotEmpty() }
        val ec = card(CARD2)
        ec.addView(text("Evidence coverage: $withEv/${missions.size} missions have evidence attached", 15f, true))
        ec.addView(text("Missing evidence is shown as missing — never filled in by the app.", 13f, false, MUTED))
        content.addView(ec)
        missions.forEach { m ->
            val c = card()
            c.addView(text("${m.id} · ${m.title}", 16f, true))
            c.addView(text("Status: ${m.status}", 13f, false, MUTED))
            if (m.evidence.isEmpty()) c.addView(text("No evidence attached yet.", 14f, false, MUTED))
            m.evidence.forEach { c.addView(text("▸ $it", 14f, false, MUTED)) }
            content.addView(c)
        }
    }

    private fun showHandoff() {
        content.addView(text("Handoff — assign work with proof required", 20f, true, GOLD))
        content.addView(text("Build a packet any executor (agent, Mika, Claude Code, Codex, browser) can run. Copying a packet executes nothing; consequential steps stop for Founder approval, and results return as evidence for Critic verification.", 13f, false, MUTED))
        val task = inputField("Task: what outcome, exactly?")
        val evidenceReq = inputField("Evidence required, e.g. commit hash + test output + live read-back")
        content.addView(text("1 · Task", 15f, true)); content.addView(task)
        content.addView(text("2 · Evidence required", 15f, true)); content.addView(evidenceReq)
        content.addView(text("3 · Owner (tap to choose)", 15f, true))
        var owner = "MB-16 Muse CEO to delegate"
        val ownerLine = text("Owner: $owner", 14f, true, GOLD)
        val ownerRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        listOf("MB-01 Coordinator", "MB-02 Researcher", "MB-03 Drafter", "MB-16 Muse CEO", "MB-17 Governance", "MB-18 Growth")
            .forEach { name ->
                ownerRow.addView(actionButton(name.substringBefore(" ")) {
                    owner = name; ownerLine.text = "Owner: $owner"
                })
            }
        val ownerScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        ownerScroll.addView(ownerRow); content.addView(ownerScroll); content.addView(ownerLine)
        val out = text("", 14f, false, MUTED)
        content.addView(actionButton("Build handoff packet", true) {
            val t = task.text.toString().trim()
            if (t.isBlank()) { Toast.makeText(this, "Describe the task first", Toast.LENGTH_SHORT).show() }
            else {
                val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date())
                val packet = "HANDOFF PACKET ($stamp · ${modeLabel()})\nOwner: $owner\nTask: $t\n" +
                    "Evidence required: ${evidenceReq.text.toString().trim().ifBlank { "deliverable + test/read-back proof" }}\n" +
                    "Guard: stop before money / publishing / deployment / credentials / broadcasts — Founder approval required.\n" +
                    "Return: result summary + evidence references. Status stays CLAIMED until independent Critic verifies."
                val prev = prefs().getString("handoff_packets", "").orEmpty()
                prefs().edit().putString("handoff_packets", (packet + "\n---\n" + prev).take(8000)).apply()
                out.text = packet
            }
        })
        content.addView(actionButton("Copy packet") {
            if (out.text.isNotBlank()) {
                val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("handoff-packet", out.text.toString()))
                Toast.makeText(this, "Handoff packet copied", Toast.LENGTH_SHORT).show()
            } else Toast.makeText(this, "Build the packet first", Toast.LENGTH_SHORT).show()
        })
        content.addView(out)
        content.addView(text("Packets from current missions", 16f, true))
        if (missions.isEmpty()) content.addView(text("No missions loaded — connect or use demo mode.", 13f, false, MUTED))
        missions.forEach { m ->
            val c = card()
            c.addView(text("${m.id} · ${m.title}", 15f, true))
            c.addView(text("Owner: ${m.owner} · Status: ${m.status}", 13f, false, MUTED))
            c.addView(actionButton("Copy ${m.id} handoff") {
                val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("handoff", m.handoff))
                Toast.makeText(this, "Copied ${m.id} packet", Toast.LENGTH_SHORT).show()
            })
            content.addView(c)
        }
        val saved = prefs().getString("handoff_packets", "").orEmpty()
        if (saved.isNotBlank()) {
            content.addView(text("Saved packets (this device)", 16f, true))
            content.addView(text(saved, 13f, false, MUTED))
        }
    }

    private fun auditLog(): MutableList<String> =
        prefs().getString("audit_log", "").orEmpty().split("\n").filter { it.isNotBlank() }.toMutableList()

    private fun showApprovals() {
        content.addView(text("Founder Approval Centre", 20f, true, GOLD))
        content.addView(text("Local decisions persist in a device audit log and execute nothing. Backend guard: consequential actions stay blocked (403) without an out-of-band Founder approval record — no app button creates one.", 13f, false, WARN))
        backendApprovals?.let { content.addView(text(it, 13f, true, GREEN)) }
        val pending = missions.filter { it.status.contains("PENDING APPROVAL") }
        if (pending.isEmpty()) content.addView(text("No pending approvals in ${modeLabel()}.", 14f, false, MUTED))
        pending.forEach { m ->
            val c = card(CARD2)
            c.addView(text("${m.id} · ${m.title}", 16f, true))
            c.addView(text("Owner: ${m.owner}\n${m.consequential ?: ""}", 14f, false, MUTED))
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            row.addView(actionButton("Approve", true) { decide(m, true) })
            row.addView(actionButton("Reject") { decide(m, false) })
            c.addView(row)
            content.addView(c)
        }
        val log = auditLog()
        content.addView(text("Audit log (persisted locally)", 16f, true))
        if (log.isEmpty()) content.addView(text("No decisions recorded yet.", 13f, false, MUTED))
        log.forEach { content.addView(text("• $it", 13f, false, MUTED)) }
    }

    private fun decide(m: Mission, approved: Boolean) {
        val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date())
        m.status = if (approved) "APPROVED by Founder $stamp (local audit, not executed)"
                   else "REJECTED by Founder $stamp (local audit)"
        val log = auditLog()
        log.add(0, "$stamp ${m.id}: ${if (approved) "APPROVED" else "REJECTED"} — ${m.title}")
        prefs().edit().putString("audit_log", log.take(100).joinToString("\n")).apply()
        Toast.makeText(this, "${m.id} ${if (approved) "approved" else "rejected"} — audit recorded",
            Toast.LENGTH_SHORT).show()
        show(currentTab)
    }

    private fun showSystem() {
        content.addView(text("Connect · setup wizard & diagnostics", 20f, true, GOLD))
        val stateCard = card(if (liveMode) CARD else CARD2)
        stateCard.addView(text(
            when {
                liveMode -> "● LIVE — connected to ${savedServer()}"
                savedServer().isBlank() -> "○ Not set up — demo mode (labelled, no real data)"
                else -> "○ Offline — saved server not reachable; demo fallback shown"
            }, 16f, true, if (liveMode) GREEN else WARN))
        stateCard.addView(text("Status: $connectionState\nToken on device: ${if (hasToken()) "saved in Android Keystore (never shown)" else "none saved"}", 13f, false, MUTED))
        content.addView(stateCard)

        content.addView(text("Step 1 · Server URL", 16f, true, GOLD))
        content.addView(text(
            "Enter where your Vantelune backend runs. HTTPS for any hosted server. " +
            "LAN example: http://192.168.1.10:8787 (phone + computer on same Wi-Fi). " +
            "Emulator example: http://10.0.2.2:8787. Warning: localhost / 127.0.0.1 on this phone means the phone itself, not your computer.",
            13f, false, MUTED))
        val url = inputField("https://your-server.example or http://192.168.1.10:8787", savedServer())
        content.addView(url)
        val urlFeedback = text("", 13f, true, WARN); content.addView(urlFeedback)

        content.addView(text("Step 2 · Device token (if your server requires one)", 16f, true, GOLD))
        content.addView(text(
            "Only needed when VANTELUNE_API_TOKEN is set on the server. Paste the same value here — you create it server-side; " +
            "the app never generates, displays or shares it. It is encrypted with an Android Keystore AES-GCM key and sent only " +
            "as Authorization: Bearer to your server. Leave blank to keep the saved token. A 401 in diagnostics means token missing/wrong.",
            13f, false, MUTED))
        val token = inputField(
            if (hasToken()) "Token saved (Keystore) — enter to replace" else "Device token (optional)",
            password = true)
        content.addView(token)

        content.addView(text("Step 3 · Test, then connect", 16f, true, GOLD))
        content.addView(text("Diagnostics checks health (public), then agents, tasks and approvals (token-protected when enabled), with the exact failure reason for each.", 13f, false, MUTED))
        fun saveFromFields(): String? {
            val check = validateServerUrl(url.text.toString())
            urlFeedback.text = check.second
            urlFeedback.setTextColor(if (check.first == null) WARN else GREEN)
            val normalized = check.first ?: return null
            prefs().edit().putString("server_url", normalized).apply()
            val t = token.text.toString()
            if (t.isNotBlank()) { saveToken(t); token.setText("") }
            return normalized
        }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(actionButton("✓ Test connection", true) {
            if (saveFromFields() != null) runDiagnostics()
        })
        row.addView(actionButton("Save + Connect") {
            if (saveFromFields() != null) connect(silent = false)
        })
        content.addView(row)
        val row2 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row2.addView(actionButton("Demo mode") {
            liveMode = false; missions = demoMissions; liveAgents = emptyList(); backendApprovals = null
            setStatus("Demo mode — seeded data, no network", WARN); show(currentTab)
        })
        row2.addView(actionButton("Clear token") {
            prefs().edit().remove("token_enc").remove("token_iv").apply()
            Toast.makeText(this, "Saved token cleared from this device", Toast.LENGTH_SHORT).show()
            show(currentTab)
        })
        row2.addView(actionButton("Clear server") {
            prefs().edit().remove("server_url").apply()
            liveMode = false; missions = demoMissions
            setStatus("Server cleared — demo mode", WARN); show(currentTab)
        })
        content.addView(row2)
        val diagLines = diagnostics.ifEmpty {
            prefs().getString("last_diagnostics", "").orEmpty().split("\n").filter { it.isNotBlank() }
        }
        if (diagLines.isNotEmpty()) {
            val dc = card()
            dc.addView(text("Diagnostics result", 16f, true))
            diagLines.forEach { line ->
                dc.addView(text(line, 13f, false,
                    if (line.startsWith("✓")) GREEN else if (line.startsWith("✗")) WARN else MUTED))
            }
            content.addView(dc)
        }
        content.addView(text("Step 4 · Notifications & account", 16f, true, GOLD))
        val notifyOn = prefs().getBoolean("notify_pref", false)
        content.addView(text("Push notifications: ${if (notifyOn) "preference ON" else "preference OFF"} — no push service is connected yet, so nothing is delivered. Preference is saved only.", 13f, false, MUTED))
        content.addView(actionButton(if (notifyOn) "Turn preference off" else "Turn preference on") {
            prefs().edit().putBoolean("notify_pref", !notifyOn).apply(); show(currentTab)
        })
        content.addView(text("Account: single Founder device token (no user accounts / tenant isolation yet). Guard: money, publishing, deployment, credentials and broadcasts always require Founder approval.", 13f, true, WARN))
        content.addView(text("Connector lifecycle — honest state in this app", 16f, true))
        listOf(
            "GitHub — NOT CONNECTED in app (no in-app connection test)",
            "Cloudflare — NOT CONNECTED (sign-in + approval required)",
            "Google Workspace — NOT CONNECTED in app",
            "Stripe — NOT CONNECTED (charging requires Founder approval)",
            "HubSpot — PROPOSED only"
        ).forEach { content.addView(text("• $it", 13f, false, MUTED)) }
        content.addView(text("Lifecycle: PROPOSED → APPROVED → CONFIGURED → CONNECTED → TESTED → VERIFIED. Nothing above is claimed connected without a real test.", 13f, false, MUTED))
    }

    /** Returns normalized URL (or null) + human feedback. Never guesses a host. */
    private fun validateServerUrl(raw: String): Pair<String?, String> {
        var s = raw.trim()
        if (s.isBlank()) return null to "✗ Enter a server URL first — or stay in labelled demo mode."
        if (s.contains(" ") || s.contains("\n")) return null to "✗ URL contains spaces. Paste only the address, no label or trailing text."
        if (!s.contains("://")) s = "https://$s"
        val parsed = try { URL(s) } catch (e: Exception) {
            return null to "✗ Not a valid URL. Example: https://your-server.example or http://192.168.1.10:8787"
        }
        if (parsed.protocol != "http" && parsed.protocol != "https")
            return null to "✗ Only http:// or https:// servers are supported."
        if (parsed.host.isNullOrBlank()) return null to "✗ URL has no host name or IP address."
        if (parsed.userInfo != null) return null to "✗ Do not put a username/password in the URL — use the token field below."
        val normalized = s.trimEnd('/')
        val host = parsed.host.lowercase(Locale.US)
        val notes = mutableListOf<String>()
        if (host == "localhost" || host == "127.0.0.1")
            notes.add("⚠ $host on this phone is the phone itself. For a computer on your Wi-Fi use its LAN IP; for an emulator use 10.0.2.2.")
        if (parsed.protocol == "http" && host != "localhost" && host != "127.0.0.1" &&
            !host.startsWith("192.168.") && !host.startsWith("10.") && host != "10.0.2.2")
            notes.add("⚠ Plain http:// to a public host sends your token unencrypted. Use https:// for hosted servers.")
        if (parsed.path.isNotBlank() && parsed.path != "/")
            notes.add("Note: path “${parsed.path}” kept — endpoints are appended after it (…/api/health).")
        return normalized to (listOf("✓ URL looks valid: $normalized") + notes).joinToString("\n")
    }

    private fun friendlyError(endpoint: String, e: Exception): String {
        val msg = e.message ?: e.javaClass.simpleName
        return when {
            msg.contains("HTTP 401") -> "✗ $endpoint — 401 Unauthorized: server requires a token and yours is missing/wrong. Set VANTELUNE_API_TOKEN on the server and paste the same value in Step 2."
            msg.contains("HTTP 403") -> "✗ $endpoint — 403 Forbidden: guard refused this request."
            msg.contains("HTTP 404") -> "✗ $endpoint — 404 Not found: older backend without this endpoint, or wrong base URL/path."
            msg.contains("HTTP 5") -> "✗ $endpoint — server error ($msg). Check backend logs."
            e is java.net.UnknownHostException -> "✗ $endpoint — host not found (DNS). Check spelling; LAN IPs only work on the same Wi-Fi."
            e is java.net.ConnectException -> "✗ $endpoint — connection refused. Is the backend running and listening beyond 127.0.0.1? Check port and firewall."
            e is java.net.SocketTimeoutException -> "✗ $endpoint — timed out after 8s. Server unreachable from this phone (network, tunnel or hosting)."
            msg.contains("CLEARTEXT", true) -> "✗ $endpoint — cleartext HTTP blocked. Use https:// or a LAN http:// address."
            msg.contains("SSL", true) || msg.contains("certificate", true) -> "✗ $endpoint — TLS/certificate problem ($msg). Fix the server certificate; do not bypass it."
            else -> "✗ $endpoint — $msg"
        }
    }

    private fun runDiagnostics() {
        val base = savedServer()
        if (base.isBlank()) { setStatus("No server URL saved — demo mode", WARN); return }
        setStatus("Running diagnostics against $base …", WARN)
        diagnostics = listOf("Running… checking /api/health, /api/agents, /api/tasks, /api/approvals")
        show(currentTab)
        Thread {
            val lines = mutableListOf<String>()
            val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date())
            lines.add("Diagnostics $stamp · $base · token ${if (hasToken()) "saved" else "none"}")
            val healthOk: Boolean; val tasksOk: Boolean
            fun check(path: String, describe: (JSONObject) -> String): Boolean {
                val started = System.currentTimeMillis()
                return try {
                    val json = JSONObject(getJson("$base$path"))
                    lines.add("✓ $path — ${describe(json)} · ${System.currentTimeMillis() - started}ms")
                    true
                } catch (e: Exception) {
                    lines.add(friendlyError(path, e)); false
                }
            }
            healthOk = check("/api/health") { h ->
                "product=${h.optString("product", "?")} authRequired=${h.optBoolean("authRequired")}"
            }
            check("/api/agents") { a -> "${a.optJSONArray("agents")?.length() ?: 0} agents" }
            tasksOk = check("/api/tasks") { t -> "${t.optJSONArray("tasks")?.length() ?: 0} missions" }
            check("/api/approvals") { a ->
                "${a.optJSONArray("approvals")?.length() ?: 0} approvals on record (read-only)"
            }
            lines.add(when {
                healthOk && tasksOk -> "Result: backend reachable — tap Save + Connect to load live data."
                healthOk -> "Result: server is up but protected endpoints failed — most likely token (401) or old backend (404). Demo data stays labelled."
                else -> "Result: backend unreachable from this phone. Nothing was faked; demo mode remains. Fix URL/network/hosting, then re-test."
            })
            diagnostics = lines
            prefs().edit().putString("last_diagnostics", lines.joinToString("\n")).apply()
            if (healthOk && tasksOk) connect(silent = true)
            else runOnUiThread { show(currentTab) }
        }.start()
    }

    private fun setStatus(s: String, color: Int) {
        connectionState = s
        runOnUiThread { statusLine.text = s; statusLine.setTextColor(color) }
    }

    private fun connect(silent: Boolean) {
        val base = savedServer()
        if (base.isBlank()) { if (!silent) setStatus("No server URL saved — demo mode", WARN); return }
        val check = validateServerUrl(base)
        if (check.first == null) { setStatus(check.second, WARN); return }
        setStatus("Connecting to $base …", WARN)
        Thread {
            try {
                val health = JSONObject(getJson("$base/api/health"))
                val tasksJson = JSONObject(getJson("$base/api/tasks"))
                try {
                    val agentsJson = JSONObject(getJson("$base/api/agents"))
                    val aa = agentsJson.optJSONArray("agents")
                    val lines = mutableListOf<String>()
                    if (aa != null) for (i in 0 until aa.length()) {
                        val a = aa.optJSONObject(i) ?: continue
                        val live = a.optJSONObject("live")
                        lines.add("${a.optString("id")} · ${a.optString("name", a.optString("slug"))}" +
                            "\nState: ${live?.optString("status") ?: "UNKNOWN"} · ${live?.optString("detail") ?: ""}")
                    }
                    liveAgents = lines
                } catch (e: Exception) { liveAgents = emptyList() }
                try {
                    val ap = JSONObject(getJson("$base/api/approvals"))
                    backendApprovals = "Backend approvals on record: ${ap.optJSONArray("approvals")?.length() ?: 0}" +
                        " · executed consequential: ${ap.optJSONObject("executedActions")?.length() ?: 0}" +
                        " (read-only; guard blocks without approval)"
                } catch (e: Exception) { backendApprovals = null }
                val arr = tasksJson.optJSONArray("tasks")
                val live = mutableListOf<Mission>()
                if (arr != null) for (i in 0 until arr.length()) {
                    val t = arr.optJSONObject(i) ?: continue
                    val id = t.optString("id", "task-$i")
                    val title = t.optString("title", t.optString("name", "Untitled mission"))
                    val owner = t.optString("owner", t.optString("ownerId", "unassigned"))
                    val status = t.optString("status", "UNKNOWN")
                    val ev = mutableListOf<String>()
                    t.optJSONArray("evidence")?.let { e ->
                        for (j in 0 until e.length()) ev.add(e.optString(j))
                    }
                    if (ev.isEmpty()) t.optString("evidence").takeIf { it.isNotBlank() }?.let { ev.add(it) }
                    val cons = if (status.contains("PENDING", true) || status.contains("APPROVAL", true))
                        "Consequential — requires Founder approval" else null
                    live.add(Mission(id, title, owner, cons, status, ev,
                        "Handoff $id\nOwner: $owner\nTask: $title\nReturn: evidence for Critic verification."))
                }
                liveMode = true; missions = live
                setStatus("● LIVE · ${health.optString("product", "vantelune")} · ${live.size} missions", GREEN)
            } catch (e: Exception) {
                liveMode = false; missions = demoMissions; liveAgents = emptyList(); backendApprovals = null
                setStatus("Offline — demo fallback. " + friendlyError("connect", e).removePrefix("✗ connect — "), WARN)
            }
            runOnUiThread { show(currentTab) }
        }.start()
    }

    private fun getJson(url: String): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 8000; conn.readTimeout = 8000
        conn.setRequestProperty("Accept", "application/json")
        loadToken()?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
        val code = conn.responseCode
        val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.readText().orEmpty()
        conn.disconnect()
        if (code !in 200..299) throw RuntimeException("HTTP $code from $url")
        return body
    }

    private fun postJson(url: String, payload: String): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = "POST"; conn.doOutput = true
        conn.connectTimeout = 8000; conn.readTimeout = 8000
        conn.setRequestProperty("Content-Type", "application/json")
        loadToken()?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
        conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.readText().orEmpty()
        conn.disconnect()
        if (code !in 200..299) throw RuntimeException("HTTP $code from $url")
        return body
    }

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build())
        return gen.generateKey()
    }
    private fun hasToken() = prefs().contains("token_enc")
    private fun saveToken(token: String) {
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey())
            val enc = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            prefs().edit()
                .putString("token_iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .putString("token_enc", Base64.encodeToString(enc, Base64.NO_WRAP))
                .apply()
        } catch (e: Exception) {
            Toast.makeText(this, "Token save failed: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }
    private fun loadToken(): String? {
        return try {
            val iv = prefs().getString("token_iv", null) ?: return null
            val enc = prefs().getString("token_enc", null) ?: return null
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey(),
                GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            String(cipher.doFinal(Base64.decode(enc, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (e: Exception) { null }
    }
}
