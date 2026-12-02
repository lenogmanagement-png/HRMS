import { ecsPath, MAX_PAYROLL_FILE_BYTES } from "@workspace/db/ecs-payroll";

export const ecsApi = `/api${ecsPath}`;
export const ecsKey = ["ecs-payroll"] as const;
export async function ecsRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(ecsApi + path, {
    method,
    credentials: "include",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.error || `Request failed (${response.status}).`);
  return data as T;
}

export async function fileAttachment(form: FormData, field = "attachment") {
  const file = form.get(field);
  if (!(file instanceof File) || !file.name) return undefined;
  if (!file.size || file.size > MAX_PAYROLL_FILE_BYTES)
    throw new Error("Choose a non-empty file up to 10 MB.");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  return { name: file.name, base64: data.slice(data.indexOf(",") + 1) };
}
export type Attachment = Awaited<ReturnType<typeof fileAttachment>>;
