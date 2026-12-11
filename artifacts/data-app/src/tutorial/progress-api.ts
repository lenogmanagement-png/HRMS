/** The learner's own finished lessons. The one thing the tutorial saves. */
export interface LessonProgress {
  lessonId: string;
  completedAt: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export function fetchTutorialProgress(): Promise<LessonProgress[]> {
  return request<LessonProgress[]>("/api/tutorial/progress");
}

export function markLessonComplete(lessonId: string): Promise<LessonProgress> {
  return request<LessonProgress>("/api/tutorial/progress", {
    method: "POST",
    body: JSON.stringify({ lessonId }),
  });
}
