"use strict";
const $ = (selector) => document.querySelector(selector);
const dashboard = $("#dashboard"),
  message = $("#message"),
  dialog = $("dialog");
const escapeText = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const money = (cents) =>
  cents == null
    ? "—"
    : "RM " +
      (Number(cents) / 100).toLocaleString("en-MY", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const date = (value) => (value ? new Date(value).toLocaleString() : "Pending");
const statuses = {
  draft: "DRAFT",
  submitted: "PENDING HOD REVIEW",
  returned: "RETURNED",
  reviewed: "HOD REVIEWED",
  pending: "PENDING CEO APPROVAL",
  approved: "APPROVED",
  rejected: "REJECTED / CLOSED",
};
let month = new Date()
  .toLocaleDateString("sv-SE", { timeZone: "Asia/Kuala_Lumpur" })
  .slice(0, 7);
let key,
  state,
  objectUrl,
  busy = false,
  selected,
  filter = "";
function clear() {
  key = null;
  state = null;
  dashboard.replaceChildren();
  dialog.close();
  $("#viewer").replaceChildren();
  sessionStorage.removeItem("payroll");
  sessionStorage.removeItem("expires");
}
async function api(route, data, pdf) {
  const headers = {
    "Content-Type": pdf ? "application/pdf" : "application/json",
  };
  if (key) headers.Authorization = "Bearer " + key;
  if (pdf) headers["X-FTE-Command"] = JSON.stringify(data);
  const res = await fetch("/workspace/" + route, {
    method: "POST",
    headers,
    body: pdf || JSON.stringify(data),
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok) {
    if (res.status === 403) clear();
    throw Error((await res.json()).error);
  }
  return route === "file" ? res.blob() : res.json();
}
function act(action, params = {}, pdf) {
  return api(pdf ? "upload" : "action", { action, month, ...params }, pdf);
}
async function run(fn) {
  if (busy) return;
  busy = true;
  dashboard.inert = true;
  message.textContent = "Working…";
  try {
    await fn();
    message.textContent = "";
  } catch (e) {
    message.textContent = e.message;
  } finally {
    busy = false;
    dashboard.inert = false;
  }
}
const options = (list, id) =>
  list
    .map(
      (p) =>
        `<option value="${p.id}" ${p.id === id ? "selected" : ""}>${escapeText(p.name)}</option>`,
    )
    .join("");
const btn = (action, label, cls = "", disabled = false) =>
  `<button data-action="${action}" class="${cls}" ${disabled ? "disabled" : ""}>${label}</button>`;
const status = (r, c) =>
  r.status === "reviewed" && c.status === "pending" ? "pending" : r.status;
const reviewers = (id) => state.people.filter((p) => p.departmentIds.includes(id));
function creation(c) {
  if (
    state.mode !== "edit" ||
    state.role !== "initiator" ||
    (c && c.status !== "open")
  )
    return "";
  const available = state.departments.filter(
    (d) =>
      !c ||
      (c.roster.includes(d.id) &&
        !c.items.some((r) => r.departmentId === d.id)),
  );
  if (!available.length) return "";
  return `<details><summary>Create New Payroll</summary>
 <div class="row"><label>Payroll category <select><option>FTE &amp; ICS</option></select></label>
 <label>Department <select id="department">${options(available)}</select></label>
 <label>Assigned HOD <select id="hod"></select></label>
 ${c ? "" : `<label>CEO Approver <select id="ceo">${options(state.people.filter((p) => p.ceo))}</select></label>`}</div>
 ${
   c
     ? ""
     : `<fieldset><legend>Expected departments for ${month}</legend>
 <p>Confirm the complete list before creating the first draft. This locks the monthly roster.</p>
 ${state.departments.map((d) => `<label><input type="checkbox" value="${d.id}" checked>${escapeText(d.name)}</label>`).join("")}</fieldset>`
 }
 <div class="row">${btn("create", "Create draft", "primary")}</div></details>`;
}
function updateHod() {
  if ($("#department"))
    $("#hod").innerHTML =
      options(reviewers(Number($("#department").value))) ||
      '<option value="">No eligible HOD</option>';
}
function detail(r, c, index) {
  const edit = state.mode === "edit" && r.current;
  const draft = edit && c.owner && r.status === "draft";
  const approved = r.status === "approved";
  const canSign = edit && c.chief && c.status === "pending" && !r.signedAt;
  return `<article data-index="${index}">
 <h3>${escapeText(r.department)} · Version ${r.version} · ${statuses[status(r, c)]}</h3>
 <p class="muted">Submission ${r.id} · ${month} · Total Nett Wages ${money(r.cents)}</p>
 <p>Prepared by ${escapeText(r.initiator)} · ${date(r.preparedAt)} ${r.submittedAt ? " · Submitted " + date(r.submittedAt) : ""}</p>
 <p>HOD ${escapeText(r.reviewer)} · ${date(r.reviewedAt)}</p>
 <p>CEO ${escapeText(r.approver)} · ${date(r.signedAt)}</p>
 ${r.comment ? `<p><b>Return comments</b> · ${escapeText(r.comment)}</p>` : ""}
 ${edit && state.role === "hod" && r.status === "submitted" ? "<p>Preview the summary before forwarding.</p>" : ""}
 <div class="row">
 ${r.uploaded && !c.chief ? btn("source", "Original source PDF") : ""}
 ${r.uploaded ? btn("preview", approved ? "View Final PDF" : c.chief ? "Open Department PDF" : "Preview") : ""}
 ${approved ? btn("download", "Download") + btn("audit", "View Audit Trail") : ""}
 ${canSign ? btn("sign", "Sign department PDF", "primary") : ""}
 ${edit && state.role === "hod" && r.status === "submitted" ? btn("forward", "Reviewed &amp; Forward", "primary") + btn("return", "Reject &amp; Return", "danger") : ""}
 ${edit && c.owner && r.status === "returned" ? btn("correct", "Edit in new version", "primary") : ""}</div>
 ${
   draft
     ? `<label>${r.uploaded ? "Replace File" : "Import Payroll File"}<input type="file" accept="application/pdf"></label>
 <p class="muted">Upload one department’s Infotech PDF. ${r.uploaded ? "Suggested total " + money(r.suggestion) + ". Open the original PDF and verify the month, department and total before confirming." : ""}</p>
 <div class="row"><label>Total Nett Wages (RM) <input id="amount" inputmode="decimal" value="${r.cents === null ? "" : (r.cents / 100).toFixed(2)}"></label>
 <label>Assigned HOD <select id="reviewer">${options(reviewers(r.departmentId), r.reviewerId)}</select></label></div>
 <div class="row">${btn("save", "Save Draft")}${btn("confirm", "Confirm Details", "", !r.uploaded)}
 ${btn("prepare", "Confirm Prepared By", "", !r.confirmed || r.preparedAt)}
 ${btn("submit", r.resubmission ? "Resubmit to HOD" : "Submit to HOD", "primary", !r.preparedAt)}</div>`
     : ""
 }
 </article>`;
}
function cycle(c, i) {
  const rows = c.items.filter((r) => r.current);
  const pending = c.status === "pending";
  const edit = state.mode === "edit";
  const visible = rows.filter((r) => !filter || status(r, c) === filter);
  const roster = c.roster
    .map((id) => state.departments.find((d) => d.id === id)?.name)
    .filter(Boolean);
  return `<section data-cycle="${i}">
 <h2>${c.batch ? "Monthly approval batch" : "Department submissions"} · ${c.status === "open" ? "In progress" : statuses[c.status]}</h2>
 <p class="muted">${c.batch ? "Batch " + c.batch : "Cycle " + c.id}${c.previous ? " · Replaces batch " + c.previousBatch : ""} ${c.decidedAt ? date(c.decidedAt) : ""}</p>
 ${c.reason ? "<p>Rejection reason · " + escapeText(c.reason) + "</p>" : ""}
 ${c.owner && roster.length ? "<p>Expected · " + escapeText(roster.join(", ")) + "</p>" : ""}
 <div class="stats"><span>${c.owner || c.chief ? "Expected" : "Assigned"}<b>${c.roster.length}</b></span>
 ${Object.entries(statuses)
   .filter(([k]) => k !== "rejected" || c.status === "rejected")
   .map(
     ([k, label]) =>
       `<span>${label}<b>${rows.filter((r) => status(r, c) === k).length}</b></span>`,
   )
   .join("")}</div>
 ${c.batch && (c.chief || c.owner) ? `<h3>Monthly total · ${money(rows.reduce((n, r) => n + r.cents, 0))}</h3>` : ""}
 <details open><summary>${c.batch ? "View Batch" : "Submission status"}</summary>
 <div class="scroll"><table><thead><tr><th>Department</th><th>Nett wages</th><th>HOD reviewer</th><th>Status</th><th></th></tr></thead><tbody>
 ${visible.map((r) => `<tr><td>${escapeText(r.department)}</td><td>${money(r.cents)}</td><td>${escapeText(r.reviewer)}</td><td>${statuses[status(r, c)]}</td><td><button data-open="${r.id}">Open</button></td></tr>`).join("")}</tbody></table></div>
 ${visible.some((r) => r.id === selected) ? c.items.map((r, j) => (r.id === selected ? detail(r, c, j) : "")).join("") : ""}
 </details>
 ${
   c.chief && pending && edit
     ? `<div class="row">${btn(
         "approve",
         "Approve Batch",
         "primary",
         rows.some((r) => !r.signedAt),
       )}${btn("reject", "Reject Batch", "danger")}</div><p>Open and sign each department PDF before approving.</p>`
     : ""
 }
 ${i === 0 && c.owner && edit && c.status === "rejected" ? btn("restart", "Create linked replacement", "primary") : ""}
 </section>`;
}
function inbox() {
  if (state.role !== "hod") return "";
  const rows = state.inbox.map((r) => `<tr>
    <td>${r.month}</td><td>${escapeText(r.department)}</td><td>${money(r.cents)}</td>
    <td>${r.id}</td><td>${escapeText(r.initiator)}</td><td>${date(r.submittedAt)}</td>
    <td>${statuses[r.status]}</td>
    <td><button class="primary" data-review="${r.id}">Open PDF</button></td>
  </tr>`);
  return `<section><h3>Pending across all months · ${rows.length}</h3>
    ${rows.length ? `<div class="scroll"><table><thead><tr>
    <th>Payroll month</th><th>Department</th><th>Total nett wages (RM)</th>
    <th>Submission reference</th><th>Submitted by</th><th>Submission date</th>
    <th>Review status</th><th>Available actions</th>
    </tr></thead><tbody>${rows.join("")}</tbody></table></div>` : "No pending reviews."}
    </section><h2>Monthly records</h2>`;
}

async function openReview(id) {
  const entry = state.inbox.find((r) => r.id === id);
  month = entry.month;
  selected = id;
  filter = "";
  dashboard.replaceChildren();
  await refresh();
  const cycle = state.cycles.find((c) =>
    c.items.some((r) => r.current && r.id === id && r.status === "submitted"),
  );
  if (!cycle) throw Error("This review is no longer pending.");
  const row = cycle.items.find((r) => r.current && r.id === id);
  $("article")?.scrollIntoView({ block: "nearest" });
  await documentAction("preview", {
    cycle: cycle.id, id, version: row.version, revision: row.revision,
  });
}

function draw() {
  const title = {
    initiator: "My payroll submissions",
    hod: "HOD Review Inbox",
    ceo: "Monthly approval batches",
  }[state.role];
  dashboard.innerHTML = `<nav><h2>${title}</h2><span>${escapeText(state.actor)} · ${state.mode === "view" ? "View only" : "Edit"}</span></nav>
 ${inbox()}
 <div class="row"><label>Payroll month <input type="month" id="month" value="${month}"></label>
 <label>Status <select id="status"><option value="">All statuses</option>${Object.entries(
   statuses,
 )
   .map(
     ([k, v]) =>
       `<option value="${k}" ${k === filter ? "selected" : ""}>${v}</option>`,
   )
   .join("")}</select></label>${btn("refresh", "Refresh")}</div>
 ${state.notices.length ? `<details><summary>Notifications · ${escapeText(state.notices[0].event)}</summary>${state.notices.map((n) => `<p>${date(n.created_at)} · ${escapeText(n.event)} ${n.summary_id || ""}</p>`).join("")}</details>` : ""}
 ${creation(state.cycles[0])}
 ${state.cycles.map(cycle).join("") || "<section>No assigned records for this month.</section>"}
 ${state.costing.length ? `<section><h3>HROC monthly costing · Approved</h3>${state.costing.map((h) => `<p>${escapeText(state.cycles.find((c) => c.batch === h.batch).items.find((r) => r.departmentId === h.department).department)} · ${money(h.cents)}</p>`).join("")}</section>` : ""}`;
  updateHod();
}
async function refresh() {
  state = await act("dashboard");
  draw();
}
async function documentAction(action, args) {
  const kind = action === "source" ? "source" : "summary";
  const result = await act(action === "source" ? "preview" : action, {
    ...args,
    kind,
  });
  const viewer = $("#viewer");
  if (action === "audit") {
    viewer.innerText = result.events
      .map((e) =>
        [
          date(e.occurred_at),
          e.event,
          e.actor_id ? "User " + e.actor_id : "System",
        ].join(" · "),
      )
      .join("\n");
  } else {
    const blob = await api("file", result);
    objectUrl = URL.createObjectURL(blob);
    if (action === "download") {
      const a = document.createElement("a");
      a.download = args.id + "-v" + args.version + ".pdf";
      a.href = objectUrl;
      a.click();
      const url = objectUrl;
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return;
    }
    const frame = document.createElement("iframe");
    frame.title = "Payroll PDF";
    frame.src = objectUrl;
    viewer.replaceChildren(frame);
  }
  dialog.showModal();
}
async function perform(target, action, pdf) {
  if (action === "refresh") return refresh();
  const c = state.cycles[target.closest("section")?.dataset.cycle];
  const r = c?.items[target.closest("article")?.dataset.index];
  let args = c ? { cycle: c.id } : {};
  if (r)
    Object.assign(args, { id: r.id, version: r.version, revision: r.revision });
  if (["source", "preview", "download", "audit"].includes(action))
    return documentAction(action, args);
  if (action === "create") {
    args.department = Number($("#department").value);
    args.reviewer = Number($("#hod").value);
    if ($("#ceo")) {
      args.approver = Number($("#ceo").value);
      args.roster = Array.from(
        document.querySelectorAll("fieldset input:checked"),
        (el) => Number(el.value),
      );
    }
  }
  if (action === "confirm" || action === "save") {
    args.amount = $("#amount").value.trim() || undefined;
    args.reviewer = Number($("#reviewer").value);
    if (
      action === "confirm" &&
      !confirm(
        "I verified the original attachment, " +
          month +
          ", " +
          r.department +
          " and RM " +
          args.amount +
          " against Infotech.",
      )
    )
      return;
  }
  if (action === "return" || action === "reject") {
    const reason = prompt("Enter the required rejection reason.");
    if (reason === null) return;
    if (!reason.trim()) throw Error("A rejection reason is required.");
    args.reason = reason;
  }
  if (
    ["prepare", "submit", "sign", "approve", "forward", "restart"].includes(
      action,
    ) &&
    !confirm(
      "Confirm " +
        target.textContent +
        " for " +
        (r?.department || month) +
        " as " +
        state.actor +
        "?",
    )
  )
    return;
  const result = await act(action, args, pdf);
  if (action === "create") {
    selected = result.id;
    filter = "";
  }
  await refresh();
}
dashboard.onclick = (e) => {
  const t = e.target;
  if (t.dataset.review) return run(() => openReview(t.dataset.review));
  if (t.dataset.open) {
    selected = t.dataset.open;
    draw();
    $("article")?.scrollIntoView({ block: "nearest" });
  }
  if (t.dataset.action) run(() => perform(t, t.dataset.action));
};
dashboard.oninput = (e) => {
  if (["amount", "reviewer"].includes(e.target.id))
    for (const b of dashboard.querySelectorAll(
      '[data-action="submit"],[data-action="prepare"]',
    ))
      b.disabled = true;
};
dashboard.onchange = (e) => {
  const t = e.target;
  if (t.id === "department") updateHod();
  if (t.id === "month" && t.value) {
    month = t.value;
    selected = null;
    filter = "";
    dashboard.replaceChildren();
    run(refresh);
  }
  if (t.id === "status") {
    filter = t.value;
    draw();
  }
  if (t.type === "file" && t.files[0])
    run(() => perform(t, "upload", t.files[0]));
};
$("#close").onclick = () => dialog.close();
dialog.onclose = () => {
  $("#viewer").replaceChildren();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
};
window.addEventListener("pagehide", () => {
  dashboard.replaceChildren();
  dialog.close();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
run(async () => {
  const code = location.hash.slice(1);
  history.replaceState(null, "", "/workspace");
  key = code
    ? (await api("start", { code })).key
    : sessionStorage.getItem("payroll");
  if (!key) throw Error("Open this workspace from FTE & ICS Administration.");
  sessionStorage.setItem("payroll", key);
  if (code) sessionStorage.setItem("expires", String(Date.now() + 900000));
  setTimeout(
    () => {
      clear();
      message.textContent = "Session expired. Reopen from HRMS.";
    },
    Math.max(0, Number(sessionStorage.getItem("expires")) - Date.now()),
  );
  await refresh();
});
