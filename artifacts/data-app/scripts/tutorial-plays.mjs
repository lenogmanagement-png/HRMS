/**
 * How the automated tutorial test plays each lesson step, as a learner would.
 * Keyed by lesson id, then step id. A lesson or step missing here fails the
 * run, so every new step needs a line here.
 */

export const card = (page) => page.getByTestId("tutorial-card");
const next = (p) => card(p).getByTestId("tutorial-next").click();
const choose = (p, i) => card(p).getByTestId(`tutorial-choice-${i}`).click();

/** Opens a sidebar page, expanding its module (and sub-group) first when shut. */
export async function nav(p, href, ...groups) {
  const link = p.locator(`[data-tour="nav:${href}"]`);
  for (const g of groups) {
    if (await link.isVisible()) break;
    const group = p.locator(`[data-tour="nav-group:${g}"]`);
    if (await group.isVisible()) await group.click();
  }
  await link.click();
}

/** Opens a Radix select by its trigger and picks an option by its exact label. */
export async function pick(p, trigger, option) {
  await trigger.click();
  await p.getByRole("option", { name: option, exact: true }).click();
}

export const PLAYS = {
  basics: {
    welcome: next,
    "open-staff-group": (p) => p.locator('[data-tour="nav-group:Staff Directory"]').click(),
    "open-employees": (p) => p.locator('[data-tour="nav:/hrms/employees"]').click(),
    "search-employee": (p) => p.locator('[data-tour="employee-search"]').fill("LEN-0010"),
    "read-position": async (p) => {
      // A wrong answer first, to prove a question refuses it.
      await choose(p, 0);
      await card(p).getByTestId("tutorial-errors").waitFor();
      await choose(p, 1);
    },
    "open-hr-admin": (p) =>
      nav(p, "/hr-administration/independant-contractor-payroll", "HR Administration"),
    "shrink-menu": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    "expand-menu": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    theme: async (p) => {
      await p.locator('[data-tour="header-user-menu"]').click();
      await p.getByRole("menuitem", { name: /Switch to/ }).click();
    },
    refresh: (p) => p.locator('[data-tour="header-refresh"]').click(),
    "wrap-up": next,
  },
};
