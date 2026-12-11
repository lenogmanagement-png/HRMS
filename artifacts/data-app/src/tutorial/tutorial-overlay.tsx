import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { CheckCircle2, ChevronDown, ChevronUp, GraduationCap, Lightbulb, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { findTarget } from "./dom";
import { noteTutorialPress } from "./mode";
import { UI, fill, tr } from "./i18n";
import { LESSONS } from "./lessons";
import { useTutorial, WRONG_ATTEMPTS_BEFORE_ANSWER } from "./tutorial-provider";
import type { Lang, TargetSpec } from "./types";

// Above every dialog, popover and full-screen overlay in the app.
const Z = 2147483000;
const CARD_W = 380;

type Rect = { top: number; left: number; width: number; height: number };

/** True once the value has been falsy for `ms` straight (so a button that
 * briefly reads "Saving…" does not flash a "can't see it" notice). */
function useSustained(flag: boolean, ms: number): boolean {
  const [sustained, setSustained] = useState(false);
  useEffect(() => {
    if (!flag) {
      setSustained(false);
      return;
    }
    const t = setTimeout(() => setSustained(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return sustained;
}

function useTargetRect(spec: TargetSpec | undefined): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    if (!spec) {
      setRect(null);
      return;
    }
    let frame = 0;
    const tick = () => {
      const el = findTarget(spec);
      const r = el?.getBoundingClientRect();
      setRect((prev) => {
        if (!r) return prev === null ? prev : null;
        if (prev && prev.top === r.top && prev.left === r.left && prev.width === r.width && prev.height === r.height)
          return prev;
        return { top: r.top, left: r.left, width: r.width, height: r.height };
      });
    };
    tick();
    const t = setInterval(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    }, 200);
    return () => {
      clearInterval(t);
      cancelAnimationFrame(frame);
    };
  }, [typeof spec === "string" ? spec : JSON.stringify(spec)]);
  return rect;
}

/** The app's open dialog, if any (not the tutorial's own card), polled. */
function useAppDialogRect(active: boolean): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    if (!active) {
      setRect(null);
      return;
    }
    const tick = () => {
      const el = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).find((d) => {
        if (d.closest("[data-tutorial-ui]")) return false;
        const r = d.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const r = el?.getBoundingClientRect();
      setRect((prev) => {
        if (!r) return prev === null ? prev : null;
        if (prev && prev.left === r.left && prev.width === r.width && prev.top === r.top && prev.height === r.height) return prev;
        return { top: r.top, left: r.left, width: r.width, height: r.height };
      });
    };
    tick();
    const t = setInterval(tick, 300);
    return () => clearInterval(t);
  }, [active]);
  return rect;
}

function LangToggle({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="flex rounded-md border border-border overflow-hidden text-[10px] font-semibold">
      {(["en", "ms"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          className={`px-2 py-0.5 ${lang === l ? "bg-amber-500 text-black" : "text-muted-foreground hover:bg-muted"}`}
        >
          {l === "en" ? "EN" : "BM"}
        </button>
      ))}
    </div>
  );
}

/** The step card, the highlight ring and the orange frame shown during a lesson. */
export function TutorialOverlay() {
  const { run, lang, setLang, exit, next, choose, showHint, memory, start, progress } = useTutorial();
  const [, navigate] = useLocation();
  const [confirmExit, setConfirmExit] = useState(false);
  const step = run && !run.finished ? run.lesson.steps[run.index] : undefined;
  const spec = step?.target ? (typeof step.target === "function" ? step.target(memory) : step.target) : undefined;
  const rect = useTargetRect(spec);
  const targetMissing = useSustained(!!spec && !rect, 1500);
  const [minimised, setMinimised] = useState(false);
  const dialog = useAppDialogRect(!!run);

  useEffect(() => setConfirmExit(false), [run?.index, run?.lesson.id]);
  // A new step, a mistake or the end of the lesson always opens the card.
  useEffect(() => setMinimised(false), [run?.index, run?.lesson.id, run?.attempts, run?.finished]);

  if (!run) return null;

  const t = (k: keyof typeof UI) => tr(UI[k] as { en: string; ms: string }, lang);
  const total = run.lesson.steps.length;
  const page = step?.page ? (typeof step.page === "function" ? step.page(memory) : step.page) : undefined;
  const showAnswer = !!step?.answer && run.attempts >= WRONG_ATTEMPTS_BEFORE_ANSWER;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  // Move the card to the left when the highlighted control sits under it.
  const overlapsRight =
    !!rect && rect.left + rect.width > vw - CARD_W - 32 && rect.top + rect.height > vh - 380;
  // A form dialog's Save button sits at its bottom right, where the card
  // sits. With a dialog open, the card moves to the wider free side and
  // narrows to fit beside it, so it never covers the form.
  const freeLeft = dialog ? dialog.left - 24 : 0;
  const freeRight = dialog ? vw - (dialog.left + dialog.width) - 24 : 0;
  const besideDialog = !!dialog && Math.max(freeLeft, freeRight) >= 280;
  const cardWidth = besideDialog ? Math.min(CARD_W, Math.max(freeLeft, freeRight)) : CARD_W;
  const onLeft = besideDialog ? freeLeft > freeRight : overlapsRight;
  const nextLesson = LESSONS.find(
    (l) => l.id !== run.lesson.id && !progress.some((p) => p.lessonId === l.id),
  );

  return createPortal(
    <div data-tutorial-ui="" style={{ pointerEvents: "none" }}>
      {/* The frame: the whole screen is dummy data while it shows. */}
      <div
        className="fixed inset-0 border-[3px] border-amber-500/90"
        style={{ zIndex: Z, pointerEvents: "none" }}
      />
      {rect && (
        <div
          className="fixed rounded-lg ring-[3px] ring-amber-400 ring-offset-2 ring-offset-transparent shadow-[0_0_0_9999px_rgba(0,0,0,0.12)] transition-all duration-150 animate-pulse"
          style={{
            zIndex: Z,
            pointerEvents: "none",
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      )}
      <div
        role="dialog"
        aria-label="Tutorial"
        data-testid="tutorial-card"
        // aria-live keeps the card readable while an app dialog is open:
        // modal dialogs hide everything else from assistive technology, but
        // never live regions. It also reads each new step out.
        aria-live="polite"
        onPointerDownCapture={noteTutorialPress}
        className="fixed bottom-4 rounded-xl border border-amber-500/60 bg-card text-card-foreground shadow-2xl"
        style={{
          zIndex: Z + 1,
          pointerEvents: "auto",
          width: cardWidth,
          maxWidth: "calc(100vw - 32px)",
          ...(onLeft ? { left: 16 } : { right: 16 }),
        }}
      >
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-amber-500/10 rounded-t-xl">
          <GraduationCap className="h-4 w-4 text-amber-500 shrink-0" />
          <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-300 flex-1 leading-tight">
            {t("modeBadge")}
          </span>
          <LangToggle lang={lang} setLang={setLang} />
          <button
            type="button"
            onClick={() => setMinimised((m) => !m)}
            title={minimised ? t("expand") : t("minimise")}
            className="p-1 rounded hover:bg-muted text-muted-foreground"
          >
            {minimised ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {confirmExit ? null : (
            <button
              type="button"
              onClick={() => setConfirmExit(true)}
              title={t("exit")}
              data-testid="tutorial-exit"
              className="p-1 rounded hover:bg-muted text-muted-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {confirmExit && (
          <div className="px-3 py-2 border-b border-border text-xs flex items-center gap-2">
            <span className="flex-1">{t("confirmExit")}</span>
            <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={exit} data-testid="tutorial-exit-confirm">
              {t("exit")}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirmExit(false)}>
              ✕
            </Button>
          </div>
        )}

        {minimised ? (
          <button
            type="button"
            onClick={() => setMinimised(false)}
            className="w-full text-left px-4 py-2 text-xs truncate hover:bg-muted rounded-b-xl"
          >
            {run.finished
              ? t("lessonComplete")
              : `${fill(t("stepOf"), { n: run.index + 1, total })} · ${step ? tr(step.title, lang) : ""}`}
          </button>
        ) : (
        <div className="px-4 pt-3 pb-4 space-y-3">
          <div>
            <div className="text-[11px] text-muted-foreground">{tr(run.lesson.title, lang)}</div>
            {!run.finished && (
              <>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-0.5">
                  <span data-testid="tutorial-step-count">
                    {fill(t("stepOf"), { n: run.index + 1, total })}
                  </span>
                </div>
                <div className="h-1 rounded bg-muted mt-1 overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${(run.index / total) * 100}%` }}
                  />
                </div>
              </>
            )}
          </div>

          {run.restored && run.index === 0 && (
            <p className="text-[11px] rounded-md bg-muted px-2 py-1.5 text-muted-foreground">{t("restored")}</p>
          )}

          {run.finished ? (
            <div className="space-y-3" data-testid="tutorial-finished">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                <CheckCircle2 className="h-5 w-5" />
                {t("lessonComplete")}
              </div>
              <p className="text-sm text-justify">{t("lessonCompleteBody")}</p>
              <div className="flex gap-2 justify-end">
                <Button size="sm" variant="outline" onClick={exit}>
                  {t("backToWork")}
                </Button>
                {nextLesson && (
                  <Button size="sm" onClick={() => start(nextLesson.id)}>
                    {t("nextLesson")}: {tr(nextLesson.title, lang)}
                  </Button>
                )}
              </div>
            </div>
          ) : step ? (
            <div className="space-y-3">
              {run.justPassed && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  {t("done")}
                </div>
              )}
              <div>
                <h3 className="font-semibold text-sm" data-testid="tutorial-step-title">
                  {tr(step.title, lang)}
                </h3>
                <p className="text-[13px] leading-relaxed mt-1 text-justify">{tr(step.body, lang)}</p>
              </div>

              {run.errors.length > 0 && (
                <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs space-y-1" data-testid="tutorial-errors">
                  <div className="flex items-center gap-1.5 font-semibold text-red-600 dark:text-red-400">
                    <XCircle className="h-3.5 w-3.5" />
                    {t("notQuite")}
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {run.errors.map((e, i) => (
                      <li key={i}>{tr(e, lang)}</li>
                    ))}
                  </ul>
                  <div className="text-muted-foreground">
                    {fill(t("attempts"), { n: run.attempts })}
                    {step.answer && !showAnswer ? ` · ${t("answerAfter")}` : ""}
                  </div>
                </div>
              )}

              {showAnswer && step.answer && (
                <div className="rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs" data-testid="tutorial-answer">
                  <span className="font-semibold">{t("answer")}: </span>
                  {tr(step.answer, lang)}
                </div>
              )}

              {step.hint &&
                (run.hintShown ? (
                  <div className="rounded-md bg-muted px-3 py-2 text-xs flex gap-1.5">
                    <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-500 mt-0.5" />
                    <span>{tr(step.hint, lang)}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={showHint}
                    className="text-xs text-amber-600 dark:text-amber-300 hover:underline flex items-center gap-1"
                  >
                    <Lightbulb className="h-3.5 w-3.5" />
                    {t("showHint")}
                  </button>
                ))}

              {targetMissing && page && (
                <div className="text-xs flex items-center gap-2 rounded-md bg-muted px-3 py-2">
                  <span className="flex-1">{t("cantSeeTarget")}</span>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => navigate(page)}>
                    {t("takeMeThere")}
                  </Button>
                </div>
              )}

              {step.check.kind === "choice" ? (
                <div className="flex flex-col gap-1.5" data-testid="tutorial-choices">
                  {step.check.options.map((option, i) => (
                    <Button
                      key={i}
                      size="sm"
                      variant="outline"
                      className="h-auto min-h-8 justify-start whitespace-normal text-left text-xs"
                      onClick={() => choose(i)}
                      data-testid={`tutorial-choice-${i}`}
                    >
                      {tr(option, lang)}
                    </Button>
                  ))}
                </div>
              ) : step.check.kind === "next" ? (
                <div className="flex justify-end">
                  <Button size="sm" onClick={next} data-testid="tutorial-next">
                    {t("next")}
                  </Button>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground italic">{t("waiting")}</p>
              )}
            </div>
          ) : null}
        </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
