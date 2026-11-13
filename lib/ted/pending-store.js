"use strict";
// The pending-request list behind the Run Automation page (lib/ted/pending.js
// says what a request is). Postgres when the history database is configured
// (migrations/021-ted-requests.sql), memory otherwise - the list then starts
// empty after a restart and the next sweep fills it again, but what people did
// to a request (done manually, ignored) is forgotten.
//
// A sweep sees the same chat message every hour. Seeing it again refreshes the
// request's words, flags and whether the team has answered it; it never undoes
// what a person did (started, dismissed) and never brings a request back once
// it has left "pending".

// manual: a person did it by hand; answered: the team said in the chat it is done.
const STATUSES = ["pending", "answered", "started", "manual", "dismissed", "gone"];
const J = (v) => (v == null ? null : JSON.stringify(v));
const iso = (s) => { const d = s ? new Date(s) : null; return d && !isNaN(d) ? d.toISOString() : null; };
const isoOf = (v) => (v ? new Date(v).toISOString() : null);

function toRow(r) {
  return {
    id: r.id, taskId: r.task_id, commentId: r.comment_id || null, kind: r.kind,
    parentId: r.parent_id || null, clientId: r.client_id || null, clientName: r.client_name || null,
    threadTitle: r.thread_title || null, author: r.author || null, text: r.body || "", images: Number(r.images) || 0,
    requestedAt: isoOf(r.requested_at), firstSeen: isoOf(r.first_seen), source: r.source || null,
    status: r.status, statusAt: isoOf(r.status_at), statusBy: r.status_by || null, jobId: r.job_id || null,
    answeredBy: r.answered_by || null, chatMessageIds: r.chat_message_ids || [], chatAuthor: r.chat_author || null,
    chatAt: isoOf(r.chat_at), chatText: r.chat_text || "", resolvedFrom: r.resolved_from || null,
    template: r.template || null, flags: r.flags || [],
  };
}

/**
 * @param {object} [o]
 * @param {Function} [o.q] HISTORY_DB's never-throwing query (null on failure); memory when absent
 */
function createPendingStore({ q } = {}) {
  const mem = new Map();
  const db = typeof q === "function";
  const now = () => new Date().toISOString();

  /** New rows go in as pending (or answered); a row already there keeps what people did to it. */
  async function upsert(rows, { source = "sweep" } = {}) {
    let added = 0;
    for (const r of rows || []) {
      if (!r || !r.id || !r.taskId) continue;
      const first = r.answeredBy ? "answered" : "pending";
      const ids = r.chatMessageId ? [String(r.chatMessageId)] : [];
      if (db) {
        const res = await q(`INSERT INTO ted_requests (id, task_id, comment_id, kind, parent_id, client_id, client_name, thread_title,
            author, body, images, requested_at, source, status, status_at, answered_by, chat_message_ids, chat_author, chat_at,
            chat_text, resolved_from, template, flags)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, CASE WHEN $14 = 'pending' THEN NULL ELSE now() END,
            $15,$16,$17,$18,$19,$20,$21,$22)
          ON CONFLICT (id) DO UPDATE SET
            body = CASE WHEN EXCLUDED.body <> '' AND ted_requests.status IN ('pending','answered') THEN EXCLUDED.body ELSE ted_requests.body END,
            images = EXCLUDED.images,
            client_name = COALESCE(EXCLUDED.client_name, ted_requests.client_name),
            client_id = COALESCE(EXCLUDED.client_id, ted_requests.client_id),
            thread_title = COALESCE(EXCLUDED.thread_title, ted_requests.thread_title),
            parent_id = COALESCE(EXCLUDED.parent_id, ted_requests.parent_id),
            author = COALESCE(EXCLUDED.author, ted_requests.author),
            requested_at = COALESCE(ted_requests.requested_at, EXCLUDED.requested_at),
            chat_message_ids = COALESCE((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(COALESCE(ted_requests.chat_message_ids, '[]'::jsonb) || EXCLUDED.chat_message_ids) x), '[]'::jsonb),
            chat_author = COALESCE(ted_requests.chat_author, EXCLUDED.chat_author),
            chat_at = COALESCE(ted_requests.chat_at, EXCLUDED.chat_at),
            chat_text = CASE WHEN ted_requests.chat_text IS NULL OR ted_requests.chat_text = '' THEN EXCLUDED.chat_text ELSE ted_requests.chat_text END,
            resolved_from = EXCLUDED.resolved_from, template = EXCLUDED.template, flags = EXCLUDED.flags,
            answered_by = COALESCE(EXCLUDED.answered_by, ted_requests.answered_by),
            status = CASE WHEN ted_requests.status = 'pending' AND EXCLUDED.answered_by IS NOT NULL THEN 'answered'
                          WHEN ted_requests.status = 'gone' THEN 'pending' ELSE ted_requests.status END,
            status_at = CASE WHEN ted_requests.status = 'pending' AND EXCLUDED.answered_by IS NOT NULL THEN now()
                             WHEN ted_requests.status = 'gone' THEN now() ELSE ted_requests.status_at END
          RETURNING (xmax = 0) AS inserted`,
        [r.id, r.taskId, r.commentId || null, r.kind || "comment", r.parentId || null, r.clientId || null, r.clientName || null,
          r.threadTitle || null, r.author || null, String(r.text || ""), Number(r.images) || 0, iso(r.requestedAt), r.source || source,
          first, J(r.answeredBy || null), J(ids), r.chatAuthor || null, iso(r.chatAt), r.chatText || "", r.resolvedFrom || null,
          r.template || null, J(r.flags || [])]);
        if (res && res.rows[0] && res.rows[0].inserted) added++;
        continue;
      }
      const had = mem.get(r.id);
      if (!had) {
        mem.set(r.id, { id: r.id, taskId: r.taskId, commentId: r.commentId || null, kind: r.kind || "comment", parentId: r.parentId || null,
          clientId: r.clientId || null, clientName: r.clientName || null, threadTitle: r.threadTitle || null, author: r.author || null,
          text: String(r.text || ""), images: Number(r.images) || 0, requestedAt: iso(r.requestedAt), firstSeen: now(),
          source: r.source || source, status: first, statusAt: first === "pending" ? null : now(), statusBy: null, jobId: null,
          answeredBy: r.answeredBy || null, chatMessageIds: ids, chatAuthor: r.chatAuthor || null, chatAt: iso(r.chatAt),
          chatText: r.chatText || "", resolvedFrom: r.resolvedFrom || null, template: r.template || null, flags: r.flags || [] });
        added++;
        continue;
      }
      if (r.text && ["pending", "answered"].includes(had.status)) had.text = String(r.text);
      had.images = Number(r.images) || 0;
      for (const k of ["clientName", "clientId", "threadTitle", "parentId", "author"]) if (r[k]) had[k] = r[k];
      if (!had.requestedAt) had.requestedAt = iso(r.requestedAt);
      had.chatMessageIds = [...new Set([...(had.chatMessageIds || []), ...ids])];
      if (!had.chatAuthor) had.chatAuthor = r.chatAuthor || null;
      if (!had.chatAt) had.chatAt = iso(r.chatAt);
      if (!had.chatText) had.chatText = r.chatText || "";
      had.resolvedFrom = r.resolvedFrom || null; had.template = r.template || null; had.flags = r.flags || [];
      if (r.answeredBy) had.answeredBy = r.answeredBy;
      if (had.status === "gone") { had.status = "pending"; had.statusAt = now(); }
      if (r.answeredBy && had.status === "pending") { had.status = "answered"; had.statusAt = now(); }
    }
    return { added };
  }

  /**
   * The newest requests. `status`: one of STATUSES, several joined by commas
   * ("manual,answered": everything done by hand), or "all" (never "gone").
   */
  async function list({ status = "pending", limit = 300 } = {}) {
    const n = Math.max(1, Math.min(1000, Number(limit) || 300));
    const all = status === "all";
    const want = String(status).split(",").map((s) => s.trim()).filter((s) => STATUSES.includes(s));
    if (!all && !want.length) return [];
    if (db) {
      const res = await q(`SELECT * FROM ted_requests WHERE ${all ? "status <> 'gone'" : "status = ANY($2::text[])"}
        ORDER BY COALESCE(chat_at, requested_at, first_seen) DESC LIMIT $1`, all ? [n] : [n, want]);
      return res ? res.rows.map(toRow) : [];
    }
    return [...mem.values()].filter((r) => (all ? r.status !== "gone" : want.includes(r.status)))
      .sort((a, b) => String(b.chatAt || b.requestedAt || b.firstSeen).localeCompare(String(a.chatAt || a.requestedAt || a.firstSeen)))
      .slice(0, n).map((r) => ({ ...r }));
  }

  /** One request by id, or null. */
  async function get(id) {
    if (db) { const res = await q("SELECT * FROM ted_requests WHERE id = $1", [String(id)]); return res && res.rows[0] ? toRow(res.rows[0]) : null; }
    const r = mem.get(String(id));
    return r ? { ...r } : null;
  }

  async function counts() {
    const out = { pending: 0, answered: 0, started: 0, dismissed: 0, manual: 0 };
    if (db) {
      const res = await q("SELECT status, count(*)::int AS n FROM ted_requests GROUP BY status");
      for (const r of (res && res.rows) || []) if (r.status in out) out[r.status] = r.n;
      return out;
    }
    for (const r of mem.values()) if (r.status in out) out[r.status]++;
    return out;
  }

  /** The ids of the pending rows on these chat messages' tasks (the sweep's "is it still there?"). */
  async function pendingIds() {
    return (await list({ status: "pending", limit: 1000 })).map((r) => r.id);
  }

  /**
   * A person's choice - done manually, ignored ("dismissed"), or back to the queue -
   * or the sweep's "gone". Returns the row, or null.
   */
  async function setStatus(id, status, by = "") {
    if (!["pending", "manual", "dismissed", "gone"].includes(status)) throw new Error("status must be pending, manual, dismissed or gone");
    if (db) {
      const res = await q(`UPDATE ted_requests SET status = $2, status_at = now(), status_by = $3 WHERE id = $1 RETURNING *`,
        [String(id), status, by || null]);
      return res && res.rows[0] ? toRow(res.rows[0]) : null;
    }
    const r = mem.get(String(id));
    if (!r) return null;
    Object.assign(r, { status, statusAt: now(), statusBy: by || null });
    return { ...r };
  }

  /**
   * A run was created for this task (and comment): from this page, by the TED
   * webhook, or by a follow-up comment. Added when no sweep has seen it, so a
   * later sweep does not list it as pending. Seeing the same run again changes nothing.
   */
  async function markStarted({ taskId, commentId = null, jobId, by = "", text = "", clientName = null, threadTitle = null }) {
    if (!taskId || !jobId) return;
    const id = String(taskId) + ":" + (commentId ? String(commentId) : "task");
    if (db) {
      await q(`INSERT INTO ted_requests (id, task_id, comment_id, kind, client_name, thread_title, author, body, source, status, status_at, status_by, job_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'run','started',now(),$7,$9)
        ON CONFLICT (id) DO UPDATE SET status = 'started', status_at = now(),
          status_by = COALESCE(EXCLUDED.status_by, ted_requests.status_by), job_id = EXCLUDED.job_id
        WHERE ted_requests.job_id IS DISTINCT FROM EXCLUDED.job_id`,
      [id, String(taskId), commentId ? String(commentId) : null, commentId ? "comment" : "task", clientName, threadTitle, by || null,
        String(text || "").slice(0, 4000), String(jobId)]);
      return;
    }
    const r = mem.get(id);
    if (r) {
      if (r.jobId !== String(jobId)) Object.assign(r, { status: "started", statusAt: now(), statusBy: by || r.statusBy, jobId: String(jobId) });
      return;
    }
    mem.set(id, { id, taskId: String(taskId), commentId: commentId ? String(commentId) : null, kind: commentId ? "comment" : "task",
      parentId: null, clientId: null, clientName, threadTitle, author: by || null, text: String(text || "").slice(0, 4000), images: 0,
      requestedAt: null, firstSeen: now(), source: "run", status: "started", statusAt: now(), statusBy: by || null, jobId: String(jobId),
      answeredBy: null, chatMessageIds: [], chatAuthor: null, chatAt: null, chatText: "", resolvedFrom: null, template: null, flags: [] });
  }

  return { db, upsert, list, get, counts, pendingIds, setStatus, markStarted };
}

module.exports = { createPendingStore, STATUSES };
