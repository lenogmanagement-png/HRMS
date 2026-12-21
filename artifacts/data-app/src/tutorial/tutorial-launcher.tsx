import { useState } from "react";
import { CheckCircle2, Clock, GraduationCap, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/components/auth-provider";
import { UI, tr } from "./i18n";
import { PLANNED_LESSONS } from "./lessons";
import { useTutorial } from "./tutorial-provider";
import type { Lang } from "./types";

const MODULE_ORDER = [
  "basics",
  "staff",
  "training",
  "recruitment",
  "satisfaction",
  "payroll",
  "fte",
  "external",
] as const;

function LangSwitch({ lang, setLang, short }: { lang: Lang; setLang: (l: Lang) => void; short?: boolean }) {
  return (
    <div className="flex rounded-md border border-border overflow-hidden text-[11px] font-semibold shrink-0">
      {(["en", "ms"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          className={`px-2.5 py-1 ${lang === l ? "bg-amber-500 text-black" : "text-muted-foreground hover:bg-muted"}`}
        >
          {short ? (l === "en" ? "EN" : "BM") : l === "en" ? "English" : "Bahasa Melayu"}
        </button>
      ))}
    </div>
  );
}

/** Every built lesson grouped by module, plus planned ones for super admins. */
function TutorialPicker() {
  const { pickerOpen, setPickerOpen, lessons, progress, start, lang, setLang, run, showPlanned } = useTutorial();
  const done = new Map(progress.map((p) => [p.lessonId, p.completedAt]));
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "ms" ? "ms-MY" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  return (
    <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="tutorial-picker">
        <DialogHeader>
          <div className="flex items-start gap-3 pr-6">
            <div className="flex-1">
              <DialogTitle className="flex items-center gap-2">
                <GraduationCap className="h-5 w-5 text-amber-500" />
                {tr(UI.pickerTitle, lang)}
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-justify">{tr(UI.pickerIntro, lang)}</DialogDescription>
            </div>
            <LangSwitch lang={lang} setLang={setLang} />
          </div>
        </DialogHeader>
        <div className="space-y-5 mt-2">
          {MODULE_ORDER.map((mod) => {
            const built = lessons.filter((l) => l.module === mod);
            const planned = showPlanned ? PLANNED_LESSONS.filter((l) => l.module === mod) : [];
            if (built.length === 0 && planned.length === 0) return null;
            return (
              <section key={mod}>
                <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
                  {tr(UI.module[mod], lang)}
                </h3>
                <div className="space-y-2">
                  {built.map((l) => {
                    const completedAt = done.get(l.id);
                    const running = run?.lesson.id === l.id;
                    return (
                      <div
                        key={l.id}
                        className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5"
                        data-testid={`lesson-${l.id}`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm flex items-center gap-2">
                            {tr(l.title, lang)}
                            {completedAt && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="h-3 w-3" />
                                {tr(UI.completed, lang)} {fmt(completedAt)}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">{tr(l.summary, lang)}</div>
                        </div>
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1 shrink-0">
                          <Clock className="h-3 w-3" />
                          {l.minutes} {tr(UI.minutes, lang)}
                        </span>
                        <Button
                          size="sm"
                          className="h-8 shrink-0"
                          variant={completedAt ? "outline" : "default"}
                          onClick={() => start(l.id)}
                          data-testid={`start-${l.id}`}
                        >
                          {completedAt || running ? tr(UI.restart, lang) : tr(UI.start, lang)}
                        </Button>
                      </div>
                    );
                  })}
                  {planned.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2 opacity-70"
                    >
                      <div className="flex-1 text-sm">{tr(l.title, lang)}</div>
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {tr(UI.comingSoon, lang)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The header button, top left beside Home, on every page and for every role. */
export function TutorialButton() {
  const { setPickerOpen, active, lang } = useTutorial();
  return (
    <>
      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        data-tour="header-tutorial"
        title={tr(UI.openTutorial, lang)}
        className={`shrink-0 flex items-center gap-1.5 px-2 py-1.5 rounded-md transition-colors text-xs ${
          active
            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <GraduationCap className="h-3.5 w-3.5 text-amber-500" />
        <span className="hidden md:inline font-medium">{tr(UI.tutorial, lang)}</span>
      </button>
      <TutorialPicker />
    </>
  );
}

const WELCOME_KEY = "hrms.tutorial.welcomeDismissed";

/**
 * Offered once to someone who has never finished a lesson: a button alone is
 * easy to miss on a first visit. Dismissing it is remembered per person in
 * this browser; finishing any lesson hides it everywhere.
 */
export function TutorialWelcome() {
  const { progress, start, lang, setLang } = useTutorial();
  const { user } = useAuth();
  const key = `${WELCOME_KEY}.${user?.id ?? "anon"}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return true;
    }
  });
  if (!user || dismissed || progress.length > 0) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      // ignore
    }
    setDismissed(true);
  };
  return (
    <div
      data-testid="tutorial-welcome"
      className="fixed bottom-4 right-4 z-50 w-[340px] rounded-xl border border-amber-500/60 bg-card text-card-foreground shadow-2xl p-4 space-y-3"
    >
      <div className="flex items-start gap-2">
        <GraduationCap className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
        <div className="flex-1">
          <div className="font-semibold text-sm">{tr(UI.welcomeTitle, lang)}</div>
          <p className="text-xs text-muted-foreground mt-1 text-justify">{tr(UI.welcomeBody, lang)}</p>
        </div>
        <button type="button" onClick={dismiss} className="p-1 rounded hover:bg-muted text-muted-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-2">
        <LangSwitch lang={lang} setLang={setLang} short />
        <div className="flex-1" />
        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={dismiss}>
          {tr(UI.welcomeLater, lang)}
        </Button>
        <Button
          size="sm"
          className="h-8 text-xs"
          data-testid="tutorial-welcome-start"
          onClick={() => {
            dismiss();
            start("basics");
          }}
        >
          {tr(UI.welcomeStart, lang)}
        </Button>
      </div>
    </div>
  );
}
