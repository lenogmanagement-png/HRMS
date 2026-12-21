import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { AuthContext, useAuth, type AuthContextValue } from "@/components/auth-provider";
import { fetchFteAccess, type PublicUser } from "@/lib/auth-api";
import { LESSONS, findLesson } from "./lessons";
import { loadFixtureData } from "./fixtures";
import { setTutorialActive } from "./mode";
import {
  clearTutorialCookie,
  installSandbox,
  setTutorialCookie,
  uninstallSandbox,
  type SandboxResponse,
} from "./sandbox";
import { readLang, storeLang, tr } from "./i18n";
import {
  fetchTutorialProgress,
  markLessonComplete,
  type LessonProgress,
} from "./progress-api";
import type { Lang, Lesson, LessonMemory, SandboxRequest, Text } from "./types";
import { TutorialOverlay } from "./tutorial-overlay";
import { TutorialWelcome } from "./tutorial-launcher";

const RUN_KEY = "hrms.tutorial.run";
export const WRONG_ATTEMPTS_BEFORE_ANSWER = 3;

// A tab that is not running a lesson must never carry the tutorial cookie,
// or the server would refuse its real saves. It can be left behind when a
// lesson tab is closed abruptly, so clear it whenever the app starts without
// a lesson to resume.
try {
  if (!sessionStorage.getItem(RUN_KEY)) clearTutorialCookie();
} catch {
  clearTutorialCookie();
}

export interface RunState {
  lesson: Lesson;
  index: number;
  attempts: number;
  errors: Text[];
  hintShown: boolean;
  /** Briefly true after a step passes, so the card can say "Correct". */
  justPassed: boolean;
  finished: boolean;
  restored: boolean;
}

interface TutorialContextValue {
  active: boolean;
  run: RunState | null;
  lang: Lang;
  setLang: (lang: Lang) => void;
  lessons: Lesson[];
  progress: LessonProgress[];
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
  start: (lessonId: string) => void;
  exit: () => void;
  next: () => void;
  /** Answers a "choice" step with the option at `index`. */
  choose: (index: number) => void;
  /**
   * Whether the picker lists lessons that are planned but not built yet.
   * Only super admins see them (from the real account, not the tutorial one),
   * so everyone else is never offered a lesson they cannot start.
   */
  showPlanned: boolean;
  showHint: () => void;
  memory: LessonMemory;
}

const TutorialContext = createContext<TutorialContextValue | null>(null);

export function useTutorial(): TutorialContextValue {
  const ctx = useContext(TutorialContext);
  if (!ctx) throw new Error("useTutorial must be used within TutorialProvider");
  return ctx;
}

/**
 * The account as the tutorial presents it: the learner's own name, as an HR
 * super admin with both modules, edit access, and the Management and HR
 * payroll permissions, so every lesson can be taken whatever the real grants
 * are (imports, salary bands, batch approval and payment are all practised).
 * Never a super admin, so the Users page is never shown. Safe because nothing
 * reaches the real API while it is in use, and the server still applies the
 * real account to everything.
 */
function tutorialUserFor(user: PublicUser): PublicUser {
  return {
    ...user,
    role: "hr_super_admin",
    status: "approved",
    moduleAccess: ["hrms", "hr-administration"],
    moduleViewOnly: [],
    isManagement: true,
    isPayrollHr: true,
  };
}

export function TutorialProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const realUser = auth.user;
  const qc = useQueryClient();
  const [location, navigate] = useLocation();
  const [run, setRun] = useState<RunState | null>(null);
  const [lang, setLangState] = useState<Lang>(readLang);
  const [progress, setProgress] = useState<LessonProgress[]>([]);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Bumped on every start and exit. The app below is keyed on it, so every
  // screen remounts and fetches again: from the fake server when a lesson
  // starts, from the real one when it ends. Nothing from one side can linger
  // on screen in the other.
  const [epoch, setEpoch] = useState(0);
  const memoryRef = useRef<LessonMemory>({});
  const runRef = useRef<RunState | null>(null);
  runRef.current = run;
  const locationRef = useRef(location);
  locationRef.current = location;
  // The request a step's check accepted, waiting for the fake server's answer.
  const pendingPass = useRef<SandboxRequest | null>(null);

  const setLang = useCallback((next: Lang) => {
    storeLang(next);
    setLangState(next);
  }, []);

  const refreshProgress = useCallback(async () => {
    try {
      setProgress(await fetchTutorialProgress());
    } catch {
      // Progress is a nicety; the tutorial works without it.
    } finally {
      setProgressLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (realUser) void refreshProgress();
  }, [realUser?.id, refreshProgress]);

  const advance = useCallback(() => {
    const current = runRef.current;
    if (!current || current.finished) return;
    const last = current.index >= current.lesson.steps.length - 1;
    if (last) {
      setRun({ ...current, finished: true, errors: [], justPassed: false });
      void markLessonComplete(current.lesson.id)
        .then(() => refreshProgress())
        .catch(() => {});
      return;
    }
    setRun({
      ...current,
      index: current.index + 1,
      attempts: 0,
      errors: [],
      hintShown: false,
      justPassed: true,
      restored: false,
    });
  }, [refreshProgress]);

  // Clear the "Correct" flash shortly after a step passes.
  useEffect(() => {
    if (!run?.justPassed) return;
    const t = setTimeout(() => {
      setRun((r) => (r ? { ...r, justPassed: false } : r));
    }, 1400);
    return () => clearTimeout(t);
  }, [run?.justPassed, run?.index]);

  const sandboxBefore = useCallback((req: SandboxRequest): SandboxResponse | null => {
    const current = runRef.current;
    if (!current || current.finished) return null;
    const step = current.lesson.steps[current.index];
    const check = step.check;
    if (check.kind !== "request") return null;
    if (check.method !== req.method || !check.path.test(req.path)) return null;
    // Screens that save field by field send many small writes; only the ones
    // the step is about are judged, the rest go through unremarked.
    if (check.when && !check.when(req, memoryRef.current)) return null;
    const errors = check.validate?.(req, memoryRef.current) ?? [];
    if (errors.length > 0) {
      setRun({
        ...current,
        attempts: current.attempts + 1,
        errors,
        justPassed: false,
      });
      return {
        status: 422,
        body: { error: `Tutorial check: ${errors.map((e) => tr(e, readLang())).join(" ")}` },
      };
    }
    pendingPass.current = req;
    return null;
  }, []);

  const sandboxAfter = useCallback(
    (req: SandboxRequest, res: SandboxResponse) => {
      if (pendingPass.current !== req) return;
      pendingPass.current = null;
      const current = runRef.current;
      if (!current || res.status >= 400) return;
      const check = current.lesson.steps[current.index].check;
      if (check.kind === "request") check.onPass?.(req, res.body, memoryRef.current);
      advance();
    },
    [advance],
  );

  const stopSandbox = useCallback(() => {
    uninstallSandbox();
    setTutorialActive(false);
    clearTutorialCookie();
    try {
      sessionStorage.removeItem(RUN_KEY);
    } catch {
      // ignore
    }
  }, []);

  const start = useCallback(
    async (lessonId: string, restored = false) => {
      const lesson = findLesson(lessonId);
      if (!lesson || !realUser) return;
      // The dummy data loads on first use, so it never weighs on the normal app.
      const data = await loadFixtureData();
      // Fresh dummy data for every lesson: install replaces the fake server.
      installSandbox(
        tutorialUserFor(realUser) as unknown as Record<string, unknown>,
        data,
        { before: sandboxBefore, after: sandboxAfter },
        lesson.id,
      );
      setTutorialActive(true);
      setTutorialCookie();
        try {
        sessionStorage.setItem(RUN_KEY, JSON.stringify({ lessonId }));
      } catch {
        // ignore
      }
      memoryRef.current = {};
      pendingPass.current = null;
      // Drop every cached real response so no real record shows in the lesson.
      qc.clear();
      setEpoch((e) => e + 1);
      setRun({
        lesson,
        index: 0,
        attempts: 0,
        errors: [],
        hintShown: false,
        justPassed: false,
        finished: false,
        restored,
      });
      setPickerOpen(false);
      navigate(lesson.startPath);
    },
    [realUser, sandboxBefore, sandboxAfter, qc, navigate],
  );

  const exit = useCallback(() => {
    if (!runRef.current) return;
    stopSandbox();
    setRun(null);
    // And drop every dummy response, so none is mistaken for real data.
    qc.clear();
    setEpoch((e) => e + 1);
    navigate("/");
  }, [stopSandbox, qc, navigate]);

  // Resume after a reload: the dummy data lived in memory, so the lesson
  // starts again from step 1.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !realUser) return;
    resumed.current = true;
    try {
      const saved = sessionStorage.getItem(RUN_KEY);
      if (saved) {
        const { lessonId } = JSON.parse(saved) as { lessonId: string };
        void start(lessonId, true);
      }
    } catch {
      // ignore
    }
  }, [realUser, start]);

  // Signed out during a lesson: stop it without navigating.
  useEffect(() => {
    if (!realUser && runRef.current) {
      stopSandbox();
      setRun(null);
    }
  }, [realUser, stopSandbox]);

  // Keep the cookie present for as long as the lesson runs (another tab
  // starting up clears it), and take it away when this tab goes.
  const active = run !== null;
  useEffect(() => {
    if (!active) return;
    const keep = setInterval(setTutorialCookie, 2000);
    const onHide = () => clearTutorialCookie();
    const onShow = () => setTutorialCookie();
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearInterval(keep);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
    };
  }, [active]);

  // Route and on-screen checks are polled while their step is open.
  useEffect(() => {
    if (!run || run.finished) return;
    const check = run.lesson.steps[run.index].check;
    if (check.kind !== "route" && check.kind !== "dom") return;
    const evaluate = () => {
      const ok =
        check.kind === "route"
          ? check.path.test(locationRef.current)
          : check.test(memoryRef.current);
      if (ok) advance();
    };
    const t = setInterval(evaluate, 300);
    return () => clearInterval(t);
  }, [run?.index, run?.finished, run?.lesson.id, advance]);

  const next = useCallback(() => {
    const current = runRef.current;
    if (!current) return;
    if (current.lesson.steps[current.index].check.kind === "next") advance();
  }, [advance]);

  const choose = useCallback(
    (index: number) => {
      const current = runRef.current;
      if (!current || current.finished) return;
      const check = current.lesson.steps[current.index].check;
      if (check.kind !== "choice") return;
      if (index === check.correct) {
        advance();
        return;
      }
      setRun({
        ...current,
        attempts: current.attempts + 1,
        errors: [check.why ?? { en: "That is not the right answer. Look at the screen again.", ms: "Itu bukan jawapan yang betul. Lihat skrin sekali lagi." }],
        justPassed: false,
      });
    },
    [advance],
  );

  const showHint = useCallback(() => {
    setRun((r) => (r ? { ...r, hintShown: true } : r));
  }, []);

  // FTE & ICS payroll is confidential, so its lessons are listed only for
  // people who can open the module for real. Asked outside a lesson (the
  // sandbox answers inside one) and kept while a lesson runs.
  const fteAccess = useQuery({
    queryKey: ["tutorial-fte-access", realUser?.id],
    queryFn: fetchFteAccess,
    enabled: !!realUser && realUser.id > 0 && !active,
    retry: false,
    staleTime: 60_000,
  });
  const [fteAllowed, setFteAllowed] = useState(false);
  useEffect(() => {
    if (active) return;
    if (fteAccess.isError) setFteAllowed(false);
    else if (fteAccess.data) setFteAllowed(fteAccess.data.mode === "edit" || fteAccess.data.mode === "view");
  }, [active, fteAccess.data, fteAccess.isError]);
  const lessons = useMemo(() => LESSONS.filter((l) => l.module !== "fte" || fteAllowed), [fteAllowed]);

  const value = useMemo<TutorialContextValue>(
    () => ({
      active,
      run,
      lang,
      setLang,
      lessons,
      progress,
      pickerOpen,
      setPickerOpen,
      start: (id: string) => void start(id),
      exit,
      next,
      choose,
      showPlanned: realUser?.role === "super_admin",
      showHint,
      memory: memoryRef.current,
    }),
    [active, run, lang, setLang, lessons, progress, pickerOpen, start, exit, next, choose, showHint, realUser?.role],
  );

  const tutorialUser = useMemo(
    () => (realUser ? tutorialUserFor(realUser) : null),
    [realUser],
  );
  const authValue = useMemo<AuthContextValue>(
    () => (active && tutorialUser ? { ...auth, user: tutorialUser } : auth),
    [active, tutorialUser, auth],
  );

  return (
    <TutorialContext.Provider value={value}>
      <AuthContext.Provider value={authValue}>
        <Fragment key={epoch}>{children}</Fragment>
        {realUser && <TutorialOverlay />}
        {realUser && progressLoaded && !active && <TutorialWelcome />}
      </AuthContext.Provider>
    </TutorialContext.Provider>
  );
}
