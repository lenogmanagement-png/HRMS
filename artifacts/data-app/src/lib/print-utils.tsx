/**
 * A single page (e.g. Stage 5 of an SRF) can mount more than one printable
 * document at once — the CWC certificate, the Quotation, the MCS timesheet.
 * Calling window.print() with only a `.xxx-print-area { visibility: visible }`
 * CSS rule makes EVERY print area on the page visible at once, not just the
 * one whose button was clicked. This adds a scoped body class right before
 * printing (matched in index.css as `body.printing-mcs .mcs-print-area`,
 * etc.) so only the intended document shows, then removes it afterward.
 */
export type PrintAreaKind =
  | "cwc"
  | "jct"
  | "quotation"
  | "mcs"
  | "invoice"
  | "transmittal"
  | "contract-report"
  | "contract-dashboard"
  // The live commercial dashboard, exported as it stands. Distinct from
  // "contract-dashboard", which is the designed document behind Generate
  // Report — the two print the same numbers in deliberately different forms.
  | "commercial-dashboard"
  // The same dashboard as one dark landscape sheet — the presentation export.
  | "commercial-dark"
  | "hse-dashboard"
  | "hrms-dashboard"
  | "initial-quotation"
  | "manpower-timesheet"
  | "leave-application"
  | "overtime-request"
  | "expense-claim"
  | "toolbox-meeting"
  | "meeting-report"
  | "ppe-inspection"
  | "site-inspection"
  | "payroll-summary"
  | "offer-letter"
  | "capa-report"
  | "scheduled-waste";

/**
 * Takes everything that is not the print area out of the page layout, by
 * walking from the print area up to <body> and hiding each ancestor's other
 * children inline.
 *
 * The `visibility: hidden` rules in index.css are not enough on their own: a
 * hidden box still occupies its space, so the document stays as wide as the
 * sidebar plus whatever page is open, and Chrome shrinks the WHOLE page to
 * fit the paper — the document along with it. That is what forces an operator
 * to type a magic scale (129%, 148%) into the print dialog to undo it.
 *
 * The ancestors are flattened as well as emptied, because their padding,
 * max-width and flex layout would otherwise keep insetting the sheet. Every
 * touched node's `style` attribute is captured verbatim and put back when
 * printing ends.
 *
 * Documents that are portalled to be a direct child of <body> (the CWC, the
 * toolbox and PPE forms) already get this from a CSS rule and don't need it.
 */
function isolateForPrint(selector: string): () => void {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return () => {};

  const saved: Array<[HTMLElement, string | null]> = [];
  const remember = (node: HTMLElement) =>
    saved.push([node, node.getAttribute("style")]);

  let node: HTMLElement = el;
  while (node.parentElement && node !== document.body) {
    const parent = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      remember(sibling);
      sibling.style.display = "none";
    }
    remember(parent);
    parent.style.display = "block";
    parent.style.padding = "0";
    parent.style.margin = "0";
    parent.style.maxWidth = "none";
    parent.style.width = "auto";
    parent.style.overflow = "visible";
    node = parent;
  }

  return () => {
    // Innermost last: restoring in reverse leaves the DOM exactly as found.
    for (let i = saved.length - 1; i >= 0; i--) {
      const entry = saved[i];
      if (!entry) continue;
      const [target, style] = entry;
      if (style === null) target.removeAttribute("style");
      else target.setAttribute("style", style);
    }
  };
}

/**
 * Characters that are illegal in a filename on Windows or macOS, plus the
 * runs of whitespace a document number picks up when it is typed by hand.
 * Chrome would substitute its own character for these; doing it here keeps
 * the saved name predictable across browsers.
 */
function asFileName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[-\s.]+|[-\s.]+$/g, "")
    .trim();
}

export function printArea(
  kind: PrintAreaKind,
  opts?: { isolate?: boolean; fileName?: string | null },
) {
  const className = `printing-${kind}`;
  const body = document.body;
  body.classList.add(className);

  const restore = opts?.isolate ? isolateForPrint(`.${kind}-print-area`) : null;

  // Every browser seeds the "Save as PDF" filename from document.title, and
  // there is no other API for it — so naming the saved file means retitling
  // the tab for as long as the print dialog is open, then putting the real
  // title back. A blank/whitespace-only number is left alone rather than
  // saving a file called "-": better the app's own title than a broken name.
  const previousTitle = document.title;
  const fileName = opts?.fileName ? asFileName(opts.fileName) : "";
  if (fileName) document.title = fileName;

  const cleanup = () => {
    body.classList.remove(className);
    restore?.();
    if (fileName) document.title = previousTitle;
  };

  // `afterprint` fires once the print dialog closes (print or cancel) in
  // every major browser. The timeout is a safety net only, in case a browser
  // doesn't fire it reliably (some older WebViews), so the class can't get
  // stuck on indefinitely.
  const onAfterPrint = () => {
    cleanup();
    window.removeEventListener("afterprint", onAfterPrint);
  };
  window.addEventListener("afterprint", onAfterPrint);
  const safetyTimeout = window.setTimeout(() => {
    cleanup();
    window.removeEventListener("afterprint", onAfterPrint);
  }, 10_000);

  window.print();

  // If afterprint already fired synchronously (unlikely but harmless), this
  // still clears the pending timeout so it doesn't fire later on a reused page.
  window.addEventListener(
    "afterprint",
    () => window.clearTimeout(safetyTimeout),
    { once: true },
  );
}

/**
 * Resolves once every image inside `selector` has finished loading and the
 * web fonts have settled — or after `timeoutMs`, whichever comes first.
 *
 * A document that exists only for the duration of the print needs this. The
 * offer letter is portalled in at opacity 0 the instant Download is clicked,
 * so its letterhead JPEG is still in flight when Chrome snapshots the page
 * and the header band prints blank — the `aspect-ratio` on the <img> keeps
 * the space, which is why it reads as a missing letterhead rather than a
 * shifted layout. Documents that live on screen don't need this: their
 * images loaded long before anyone reached the button.
 *
 * A load error resolves as well: a broken image must not hold the dialog
 * shut, and the timeout is the same bargain — print something rather than
 * nothing if an asset never arrives.
 */
export function whenPrintAssetsReady(
  selector: string,
  timeoutMs = 5000,
): Promise<void> {
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) return Promise.resolve();

  const pending: Array<Promise<unknown>> = Array.from(
    root.querySelectorAll("img"),
  )
    .filter((img) => !img.complete || img.naturalWidth === 0)
    .map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    );

  if (document.fonts?.status === "loading") pending.push(document.fonts.ready);
  if (pending.length === 0) return Promise.resolve();

  return Promise.race([
    Promise.all(pending).then(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}
