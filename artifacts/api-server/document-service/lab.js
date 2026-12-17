// Only served by the temporary lab. Never send user-selected files to the lab.
const testActors = {
  2: "Payroll Initiator",
  3: "HOD · Finance, Engineering, Operations",
  6: "HOD · Sales",
  4: "CEO Approver · Test CEO",
  9: "HOD · Test Finance HOD",
  10: "CEO Approver · Test Deputy CEO",
};
const actorId = new URLSearchParams(location.search).get("actor") || "2";
const banner = document.createElement("aside");
banner.innerHTML = `<strong>Test workspace · Synthetic reports only</strong> · Shared test accounts. Email stays local. Test records persist across restarts.
<label>Test account <select>${Object.entries(testActors)
  .map(
    ([id, label]) =>
      `<option value="${id}" ${id === actorId ? "selected" : ""}>${label}</option>`,
  )
  .join("")}</select></label>`;
document.querySelector("header").replaceWith(banner);
banner.querySelector("select").onchange = (e) =>
  (location.search =
    "?actor=" +
    e.target.value +
    "&month=" +
    month +
    "&company=" +
    encodeURIComponent(company));
window.testWorkspace = {
  async request(route, data, key) {
    try {
      const response = await fetch("/fte-lab/" + route, {
        method: "POST",
        credentials: "same-origin",
        signal: AbortSignal.timeout(25000),
        headers: {
          "Content-Type": "application/json",
          "X-Test-Actor": actorId,
          Authorization: "Bearer " + (key || ""),
        },
        body: JSON.stringify(data),
      });
      if (response.status === 403 || response.status === 401)
        parent.postMessage("fte-lab-expired", location.origin);
      if (response.status >= 500)
        parent.postMessage("fte-lab-offline", location.origin);
      if (!response.ok)
        throw Error(
          (await response.json()).error || "Reopen the test workspace.",
        );
      return ["file", "sample"].includes(route)
        ? response.blob()
        : await response.json();
    } catch (error) {
      if (
        error instanceof TypeError ||
        error instanceof SyntaxError ||
        error.name === "TimeoutError"
      )
        parent.postMessage("fte-lab-offline", location.origin);
      throw error;
    }
  },
  async sample(row, month) {
    return this.request("sample", { month, sampleDepartment: row.department });
  },
};
