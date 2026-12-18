"use strict";
const lab = window.testWorkspace;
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
let tab = "work",
  departmentFilter = "";
const companies = ["Lenog Sdn Bhd", "Lenog Plant Services"];
let company =
  companies.find(
    (c) => c === new URLSearchParams(location.search).get("company"),
  ) || companies[0];
function companySelect(id) {
  return `<label>Company <select required id="${id}">${companies.map((c) => `<option ${c === company ? "selected" : ""}>${c}</option>`).join("")}</select></label>`;
}
function stampMaster() {
  if (!state.manager) return "";
  return `<details><summary>Company Stamp Master · ${company} · ${state.stamped ? "Configured" : "Missing"}</summary>
 <p>Changes apply to future signatures on new submissions. Select a company above to manage its stamp.</p>
 <div class="row">${lab ? "Test stamp " + (company === companies[0] ? "A" : "B") : '<label>Stamp PNG<input id="seal" type="file" accept="image/png"></label>'}
 <label>Left (mm)<input id="sx" type="number" min="1" max="18" value="5"></label>
 <label>Top offset (mm)<input id="sy" type="number" min="0" max="2" value="1"></label>
 <label>Height (mm)<input id="size" type="number" min="1" max="12" value="12"></label>
 ${btn("stamp", lab ? "Apply test stamp" : "Upload stamp")}${btn("remove", "Remove stamp", "danger", !state.stamped)}</div></details>`;
}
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
  if (lab) return lab.request(route, data, key);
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
  return api(
    pdf ? "upload" : "action",
    { action, month, company, ...params },
    pdf,
  );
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
const reviewers = (id) =>
  state.people.filter((p) => p.departmentIds.includes(id));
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
  return `<details class="create"><summary>Create New Payroll</summary><p>Choose the routing details, then create a draft to import or replace the Infotech payroll PDF.</p>
 <div class="row">${companySelect("createCompany")}<label>Payroll category <select><option>FTE &amp; ICS</option></select></label>
 <label>Payroll month <input type="month" id="createMonth" value="${month}"></label>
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
 <div class="row">${btn("create", "Create draft &amp; import PDF", "primary")}</div></details>`;
}
function updateHod() {
  if (!$("#department")) return;
  const ceo = Number($("#ceo")?.value || state.cycles[0]?.approver);
  const eligible = reviewers(Number($("#department").value)).filter(
    (p) => p.id !== ceo,
  );
  $("#hod").innerHTML =
    (eligible.length > 1
      ? '<option value="">Select assigned HOD</option>'
      : "") +
    (options(eligible) || '<option value="">No eligible HOD</option>');
}
function detail(r, c, index) {
  const edit = state.mode === "edit" && r.current;
  const draft = edit && c.owner && r.status === "draft";
  const approved = r.status === "approved";
  const canSign = edit && c.chief && c.status === "pending" && !r.signedAt;
  return `<article data-index="${index}">
 <h3>${escapeText(r.department)} · Version ${r.version} · ${statuses[status(r, c)]}</h3>
 <p class="muted">${company} · Submission ${r.id} · ${r.pax ?? "—"} pax · ${month} · Total Nett Wages ${money(r.cents)}</p>
 <p>Prepared by ${escapeText(r.initiator)} · ${escapeText(r.position || state.position || "")} · ${date(r.preparedAt)} ${r.submittedAt ? " · Submitted " + date(r.submittedAt) : ""}</p>
 <p>HOD ${escapeText(r.reviewer)} · ${date(r.reviewedAt)}</p>
 <p>CEO ${escapeText(r.approver)} · ${date(r.signedAt)}</p>
 ${r.comment ? `<p><b>Return comments</b> · ${escapeText(r.comment)}</p>` : ""}
 ${edit && state.role === "hod" && r.status === "submitted" ? "<p>Preview the summary before forwarding.</p>" : ""}
 <div class="row">
 ${r.uploaded && c.owner && !draft ? btn("source", "Original source PDF") : ""}
 ${r.uploaded ? btn("preview", approved ? "View Final PDF" : c.chief ? "Open Department PDF" : "Preview") : ""}
 ${approved ? btn("download", "Download") + btn("audit", "View Audit Trail") : ""}
 ${canSign ? btn("sign", "Sign department PDF", "primary") : ""}
 ${edit && state.role === "hod" && r.status === "submitted" ? btn("forward", "Reviewed &amp; Forward", "primary") + btn("return", "Reject &amp; Return", "danger") : ""}
 ${edit && c.owner && r.status === "returned" ? btn("correct", "Edit in new version", "primary") : ""}</div>
 ${
   draft
     ? `${
         lab
           ? `<p>Test mode accepts only the generated report for this draft. Do not enter real payroll information.</p>
 <div class="row">${btn("sample", "Download test PDF")}${btn("fixture", "Import generated test PDF", "primary")}</div>`
           : ""
       }
 <label class="pdf-import">${r.uploaded ? "Replace File" : "Import Infotech Payroll PDF"}<input type="file" accept="application/pdf"></label>
 <p class="muted">Upload one department’s Infotech PDF. ${r.uploaded ? "Suggested total " + money(r.suggestion) + ". Open the original PDF and verify the month, department and total before confirming." : ""}</p>
 ${
   r.uploaded
     ? `<div class="extraction"><strong>Infotech extraction</strong> · ${escapeText(r.filename || "Infotech.pdf")} · ${r.extractedPax ?? "Unknown"} pax
 <p>Department · ${escapeText(r.extractedDepartment || "Not detected")} &nbsp; Payroll month · ${escapeText(r.extractedMonth || "Not detected")} &nbsp; Total · ${money(r.suggestion)}</p>
 ${(r.warnings || []).map((w) => `<p role="alert">${escapeText(w)}</p>`).join("")}
 <p>Verify against the original. Replace an incorrect report. The selected department and month determine routing.</p>
 <div class="row">
 <label>Verified department <input id="sourceDepartment" maxlength="250" value="${escapeText(r.confirmed ? r.department : r.extractedDepartment)}"></label>
 <label>Verified payroll month <input type="month" id="sourceMonth" value="${r.confirmed ? month : r.extractedMonth || ""}"></label></div>
 <label>Verification note for corrections or missing values <input id="note" maxlength="2000" autocomplete="off"></label></div>`
     : ""
 }
 <div class="row"><label>Total manpower (pax)<input type="number" min="1" id="pax" value="${r.pax ?? ""}"></label><label>Total Nett Wages (RM) <input id="amount" inputmode="decimal" value="${r.cents === null ? "" : (r.cents / 100).toFixed(2)}"></label>
 <label>Assigned HOD <select id="reviewer">${options(reviewers(r.departmentId), r.reviewerId)}</select></label></div>
 <p id="signSteps" role="status">${!r.uploaded ? "Import the payroll PDF first." : !r.confirmed ? "Open the original PDF for version " + r.version + ", verify the values and select Confirm Details to enable signing." : "Details confirmed for version " + r.version + ". Saving or changing the draft requires confirmation again."}</p>
 <div class="row">${r.uploaded ? btn("source", "Original source PDF · v" + r.version) : ""}${btn("save", "Save Draft")}${btn("confirm", "Confirm Details", "", !r.uploaded)}
 ${!state.stamped ? "Company stamp required" : ""}
 ${btn("submit", r.resubmission ? "Sign &amp; Resubmit" : "Sign &amp; Submit", "primary", !r.confirmed || !state.stamped)}</div>`
     : ""
 }
 </article>`;
}
function selectedDetails(c) {
  // Keep original indexes for the version-specific document tickets.
  const current = c.items.findIndex((r) => r.id === selected && r.current);
  if (current < 0) return "";
  const history = c.items.map((r, j) =>
    r.id === selected && !r.current ? detail(r, c, j) : ""
  ).join("");
  return detail(c.items[current], c, current) +
    (history ? `<details><summary>Earlier versions · read only</summary>${history}</details>` : "");
}
function cycle(c, i) {
  const rows = c.items.filter((r) => r.current);
  const pending = c.status === "pending";
  const edit = state.mode === "edit";
  const visible = rows.filter((r) => matches(r, c));
  if (tab === "archive" && c.status !== "approved") return "";
  if ((departmentFilter || filter) && !visible.length) return "";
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
 ${c.batch && (c.chief || c.owner) ? `<h3>${company} · ${rows.length} departments · ${rows.every((r) => r.pax) ? rows.reduce((n, r) => n + r.pax, 0) : "Unknown"} pax · Monthly total · ${money(rows.reduce((n, r) => n + r.cents, 0))}</h3>${btn("package", "Preview consolidated PDF")}` : ""}
 ${c.owner && c.status === "open" ? "Missing submissions · " + escapeText(roster.filter((name) => !rows.some((r) => r.department === name)).join(", ") || "None") : ""}
 <details open><summary>${c.batch ? "View Batch" : "Submission status"}</summary>
 <div class="scroll"><table><thead><tr><th>Department</th><th>Pax</th><th>Nett wages</th><th>HOD reviewer</th><th>Status</th><th></th></tr></thead><tbody>
 ${visible.map((r) => `<tr><td>${escapeText(r.department)}</td><td>${r.pax ?? "—"}</td><td>${money(r.cents)}</td><td>${escapeText(r.reviewer)}</td><td>${statuses[status(r, c)]}</td><td><button data-open="${r.id}">Open</button></td></tr>`).join("")}</tbody></table></div>
 ${visible.some((r) => r.id === selected) ? selectedDetails(c) : ""}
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
  const rows = state.inbox.map(
    (r) => `<tr>
    <td>${r.month}</td><td>${escapeText(r.department)}</td><td>${money(r.cents)}</td>
    <td>${r.id}</td><td>${escapeText(r.initiator)}</td><td>${date(r.submittedAt)}</td>
    <td>${statuses[r.status]}</td>
    <td><button class="primary" data-review="${r.id}">Open PDF</button></td>
  </tr>`,
  );
  return `<section><h3>${company} · Pending across all months · ${rows.length}</h3>
    ${
      rows.length
        ? `<div class="scroll"><table><thead><tr>
    <th>Payroll month</th><th>Department</th><th>Total nett wages (RM)</th>
    <th>Submission reference</th><th>Submitted by</th><th>Submission date</th>
    <th>Review status</th><th>Available actions</th>
    </tr></thead><tbody>${rows.join("")}</tbody></table></div>`
        : "No pending reviews."
    }
    </section><h2>Monthly records</h2>`;
}

async function openReview(id) {
  const entry = state.inbox.find((r) => r.id === id);
  departmentFilter = "";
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
    cycle: cycle.id,
    id,
    version: row.version,
    revision: row.revision,
  });
}

function cardMatch(key, r, c) {
  if (key === "departmentApproved") return !!r.reviewedAt;
  if (key === "declined") return ["returned", "rejected"].includes(r.status);
  return status(r, c) === key;
}
function matches(r, c) {
  return (
    (!departmentFilter || String(r.departmentId) === departmentFilter) &&
    (!filter || cardMatch(filter, r, c))
  );
}
function tracker(pairs) {
  const rows = pairs.filter(({ r, c }) => matches(r, c));
  return `<section><div class="scroll"><table><thead><tr>
    <th>Payroll month</th><th>Department</th><th>Total nett wages (RM)</th>
    <th>Assigned HOD</th><th>Submission date</th><th>Current assignee</th><th>Status</th><th>Last updated</th><th></th>
    </tr></thead><tbody>${rows
      .map(
        ({ r, c }) => `<tr><td>${month}</td><td>${escapeText(r.department)}</td>
    <td>${money(r.cents)}</td><td>${escapeText(r.reviewer)}</td><td>${r.submittedAt ? date(r.submittedAt) : "—"}</td><td>${escapeText(c.status === "pending" ? r.approver : r.status === "submitted" ? r.reviewer : ["returned", "draft"].includes(r.status) ? r.initiator : "—")}</td><td>${statuses[status(r, c)]}</td>
    <td>${r.updatedAt ? date(r.updatedAt) : "—"}</td><td><button data-track="${r.id}">Open</button></td></tr>`,
      )
      .join("")}
    </tbody></table></div>${rows.length ? "" : "No matching submissions."}</section>`;
}
function draw() {
  const titles = {
    work: {
      initiator: "Payroll Submissions",
      hod: "HOD Review Inbox",
      ceo: "CEO Approval",
    }[state.role],
    tracker: "Payroll Status Tracker",
    archive: "Payroll Records & Archive",
  };
  const pairs = state.cycles.flatMap((c) =>
    c.items.filter((r) => r.current).map((r) => ({ r, c })),
  );
  const departments = new Map(
    pairs.map(({ r }) => [String(r.departmentId), r.department]),
  );
  const cards = [
    ["", "Total Payroll Submissions"],
    ["submitted", "Pending HOD Review"],
    ["departmentApproved", "Approved Departmental Summaries"],
    ["declined", "Returned Submissions"],
    ["pending", "Pending CEO Approval"],
    ["approved", "Approved Payroll"],
  ];
  dashboard.innerHTML = `<nav><h2>${titles[tab]}</h2><span>${escapeText(state.actor)} · ${state.mode === "view" ? "View only" : "Edit"}</span></nav>
  <div class="stats totals">${cards.map(([key, title]) => `<button data-count="${key}">${title}<b>${key === "approved" ? state.cycles.filter((c) => c.status === "approved").length : pairs.filter(({ r, c }) => !key || cardMatch(key, r, c)).length}</b></button>`).join("")}</div>
  <nav class="tabs">${Object.entries(titles)
    .map(
      ([k, name]) =>
        `<button data-tab="${k}" class="${k === tab ? "primary" : ""}">${name}</button>`,
    )
    .join("")}</nav>
  ${tab === "work" ? inbox() : ""}
 <div class="row">${companySelect("company")}<label>Payroll month <input type="month" id="month" value="${month}"></label>
 <label>Department <select id="filterDepartment"><option value="">All departments</option>${[...departments].map(([id, name]) => `<option value="${id}" ${id === departmentFilter ? "selected" : ""}>${escapeText(name)}</option>`).join("")}</select></label>
 <label>Status <select id="status"><option value="">All statuses</option>${Object.entries(
   {
     ...statuses,
     departmentApproved: "HOD approved (all stages)",
     declined: "All rejections",
   },
 )
   .map(
     ([k, v]) =>
       `<option value="${k}" ${k === filter ? "selected" : ""}>${v}</option>`,
   )
   .join("")}</select></label>${btn("refresh", "Refresh")}</div>
 ${
   lab
     ? `<details id="test-mail"><summary>Test email inbox · ${state.notices.length}</summary>
 <p class="muted">Messages for this account and payroll month stay in the test service. Select Refresh to check queued messages.</p>
 ${state.notices
   .map(
     (n) => `<div><strong>${escapeText(n.event)}</strong>
 ${n.email ? `<p>Captured locally · ${date(n.email.at)}</p><p>${escapeText(n.email.subject)}</p><p>${escapeText(n.email.text)}</p>` : n.queued ? "Queued" : "Skipped"}</div>`,
   )
   .join("")}</details>`
     : ""
 }
 ${state.notices.length ? `<details><summary>Notifications · ${escapeText(state.notices[0].event)}</summary>${state.notices.map((n) => `<p>${date(n.created_at)} · ${escapeText(n.event)} ${n.summary_id || ""}</p>`).join("")}</details>` : ""}
 ${tab === "work" ? creation(state.cycles[0]) + stampMaster() : ""}
 ${tab === "tracker" ? tracker(pairs) : state.cycles.map(cycle).join("") || "<section>No matching records for this month.</section>"}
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
function verification(text, comment = false) {
  const box = document.createElement("dialog");
  box.className = "verification";
  box.innerHTML = `<form method="dialog"><h2>${escapeText(text)}</h2>
    ${comment ? '<label>Required comments<textarea maxlength="2000" required></textarea></label>' : ""}
    <div class="row"><button value="ok" class="primary">Confirm</button>
    <button value="cancel" formnovalidate>Cancel</button></div></form>`;
  document.body.append(box);
  const note = box.querySelector("textarea");
  if (note)
    note.oninput = () =>
      note.setCustomValidity(note.value.trim() ? "" : "Enter a reason.");
  return new Promise((resolve) => {
    box.onclose = () => {
      resolve(box.returnValue === "ok" ? (note?.value.trim() ?? true) : null);
      box.remove();
    };
    box.showModal();
  });
}
async function perform(target, action, pdf) {
  if (action === "stamp" || action === "remove") {
    if (!(await verification(target.textContent + " for " + company + "?")))
      return;
    let image;
    if (!lab && action === "stamp") {
      const file = $("#seal").files[0];
      if (!file || file.size > 262144)
        throw Error("Select a PNG up to 256 KB.");
      image = await new Promise((ok, fail) => {
        const reader = new FileReader();
        reader.onload = () => ok(reader.result.split(",")[1]);
        reader.onerror = fail;
        reader.readAsDataURL(file);
      });
    }
    await act("stamp", {
      image,
      remove: action === "remove",
      x: +$("#sx").value,
      y: +$("#sy").value,
      size: +$("#size").value,
    });
    return refresh();
  }
  if (action === "refresh") return refresh();
  const c = state.cycles[target.closest("section")?.dataset.cycle];
  const r = c?.items[target.closest("article")?.dataset.index];
  let args = c ? { cycle: c.id } : {};
  if (r)
    Object.assign(args, { id: r.id, version: r.version, revision: r.revision });
  if (lab && action === "sample") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await lab.sample(r, month));
    a.download = "Infotech-test.pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return;
  }
  if (lab && (action === "fixture" || action === "upload")) {
    if (pdf) {
      const sample = await lab.sample(r, month);
      const expected = new Uint8Array(await sample.arrayBuffer());
      if (
        pdf.size !== sample.size ||
        !new Uint8Array(await pdf.arrayBuffer()).every(
          (byte, i) => byte === expected[i],
        )
      )
        throw Error("Only the generated test PDF for this draft is accepted.");
    }
    await lab.request(
      "upload",
      {
        action: "upload",
        month,
        company,
        filename: "Infotech-test.pdf",
        ...args,
        sampleDepartment: r.department,
      },
      key,
    );
    return refresh();
  }
  if (pdf) args.filename = pdf.name.replace(/[^ -~]/g, "_").slice(0, 255);
  if (["package", "source", "preview", "download", "audit"].includes(action))
    return documentAction(action, args);
  if (action === "create") {
    if ($("#createCompany").value !== company)
      throw Error("Select the company again.");
    args.department = Number($("#department").value);
    args.reviewer = Number($("#hod").value);
    if (!args.reviewer)
      throw Error("Select an eligible HOD for this department.");
    if ($("#ceo")) {
      args.approver = Number($("#ceo").value);
      args.roster = Array.from(
        document.querySelectorAll("fieldset input:checked"),
        (el) => Number(el.value),
      );
    }
  }
  if (action === "confirm" || action === "save") {
    if (action === "confirm") {
      args.sourceMonth = $("#sourceMonth").value;
      args.sourceDepartment = $("#sourceDepartment").value.trim();
      if (
        args.sourceMonth !== month ||
        args.sourceDepartment.toLowerCase() !== r.department.toLowerCase()
      )
        throw Error(
          "Check the department and month against this draft before confirming.",
        );
      args.verified = true;
      args.reason = $("#note")?.value.trim() || undefined;
    }
    args.pax = Number($("#pax").value) || undefined;
    if (action === "confirm" && !args.pax)
      throw Error("Enter verified manpower.");
    args.amount = $("#amount").value.trim() || undefined;
    args.reviewer = Number($("#reviewer").value);
    if (
      action === "confirm" &&
      !(await verification(
        "I verified the original attachment, " +
          month +
          ", " +
          r.department +
          ", " +
          args.pax +
          " pax and RM " +
          args.amount +
          " against Infotech.",
      ))
    )
      return;
  }
  if (action === "return" || action === "reject") {
    const reason = await verification(
      "Reject " + (r?.department || month) + "?",
      true,
    );
    if (reason === null) return;
    if (!reason.trim()) throw Error("A rejection reason is required.");
    args.reason = reason;
  }
  if (
    ["prepare", "submit", "sign", "approve", "forward", "restart"].includes(
      action,
    ) &&
    !(await verification(
      "Confirm " +
        target.textContent +
        " for " +
        company +
        " · " +
        month +
        " · " +
        (r?.department || "monthly batch") +
        " as " +
        state.actor +
        "?",
    ))
  )
    return;
  const result = await act(action, args, pdf);
  if (action === "create") {
    departmentFilter = "";
    selected = result.id;
    filter = "";
  }
  await refresh();
  if (action === "create") $("article")?.scrollIntoView({ block: "nearest" });
}
dashboard.onclick = (e) => {
  const t = e.target.closest("button") || e.target;
  if (t.dataset.tab || t.dataset.count !== undefined || t.dataset.track) {
    tab = t.dataset.tab || (t.dataset.track ? "work" : "tracker");
    departmentFilter = "";
    filter = t.dataset.count || "";
    selected = t.dataset.track;
    draw();
    $("article")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (t.dataset.review) return run(() => openReview(t.dataset.review));
  if (t.dataset.open) {
    selected = t.dataset.open;
    draw();
    $("article")?.scrollIntoView({ block: "nearest" });
  }
  if (t.dataset.action) run(() => perform(t, t.dataset.action));
};
dashboard.oninput = (e) => {
  if (
    ["pax", "amount", "reviewer", "sourceDepartment", "sourceMonth"].includes(
      e.target.id,
    )
  )
    for (const b of dashboard.querySelectorAll(
      '[data-action="submit"],[data-action="prepare"]',
    ))
      {
        b.disabled = true;
        $("#signSteps").textContent = "Details changed. Verify the values and select Confirm Details again before signing.";
      }
};
dashboard.onchange = (e) => {
  const t = e.target;
  if (t.id === "department" || t.id === "ceo") updateHod();
  if (t.id === "company" || t.id === "createCompany") {
    company = t.value;
    filter = departmentFilter = "";
    selected = null;
    dashboard.replaceChildren();
    return run(async () => {
      await refresh();
      if (t.id === "createCompany" && $(".create")) $(".create").open = true;
    });
  }
  if ((t.id === "month" || t.id === "createMonth") && t.value) {
    departmentFilter = "";
    month = t.value;
    selected = null;
    filter = "";
    dashboard.replaceChildren();
    run(async () => {
      await refresh();
      if (t.id === "createMonth" && $(".create")) $(".create").open = true;
    });
  }
  if (t.id === "filterDepartment") {
    departmentFilter = t.value;
    draw();
  }
  if (t.id === "status") {
    filter = t.value;
    draw();
  }
  if (t.id !== "seal" && t.type === "file" && t.files[0])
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
  if (lab) {
    const requested = new URLSearchParams(location.search).get("month");
    if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(requested)) month = requested;
    key = (await lab.request("start", {})).key;
    await refresh();
    parent.postMessage("fte-lab-ready", location.origin);
    return;
  }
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
