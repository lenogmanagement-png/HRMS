import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { updateEmployeeWorkBased, type Employee } from "@/lib/hrms-api";

export function EmployeeWorkBased({ employee, canWrite }: { employee: Employee; canWrite: boolean }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: () => updateEmployeeWorkBased(employee.id, value.trim() || null),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["hrms-employees"] }),
        queryClient.invalidateQueries({ queryKey: ["hrms-dashboard"] }),
      ]);
      setEditing(false);
      toast({ title: "Work Location updated" });
    },
  });
  const display = employee.workBased?.trim() || "Not Specified";
  if (!canWrite) return <span>{display}</span>;
  if (!editing) return (
    <button type="button" className="inline-flex items-center gap-1 text-left hover:underline rounded-sm focus-visible:outline focus-visible:outline-2"
      aria-label={`Edit Work Location for ${employee.fullName}: ${display}`}
      onClick={() => { setValue(employee.workBased ?? ""); mutation.reset(); setEditing(true); }}>
      {display}<Pencil className="w-3 h-3 shrink-0 text-muted-foreground" />
    </button>
  );
  return (
    <form className="min-w-52 space-y-1" onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
      <Input autoFocus aria-label={`Work Location for ${employee.fullName}`} value={value} disabled={mutation.isPending}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape" && !mutation.isPending) setEditing(false); }}
        className="h-8 text-xs" />
      <div className="flex gap-1">
        <Button type="submit" size="sm" className="h-7 text-xs" disabled={mutation.isPending}>Save</Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" disabled={mutation.isPending} onClick={() => setEditing(false)}>Cancel</Button>
      </div>
      {mutation.error && <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p>}
    </form>
  );
}
