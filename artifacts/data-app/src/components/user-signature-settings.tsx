import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  adminGetSignature,
  adminSetSignature,
  adminSetPayrollSigning,
  type PublicUser,
} from "@/lib/auth-api";

export function UserSignatureSettings({ user }: { user: PublicUser }) {
  const qc = useQueryClient();
  const signature = useQuery({
    queryKey: ["user-signature", user.id],
    queryFn: () => adminGetSignature(user.id),
  });
  const [management, setManagement] = useState(Boolean(user.isManagement));
  const [hr, setHr] = useState(Boolean(user.isPayrollHr));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function saveImage(image: string | null) {
    setBusy(true);
    setError("");
    try {
      await adminSetSignature(user.id, image);
      await qc.invalidateQueries({ queryKey: ["user-signature", user.id] });
      await qc.invalidateQueries({ queryKey: ["rrf-flow"] });
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not save signature.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="rounded border p-3 space-y-3"
      aria-label="Signature depository and payroll roles"
    >
      <h3 className="text-sm font-semibold">
        Signature depository &amp; payroll roles
      </h3>
      <p className="text-xs text-muted-foreground">
        Recruitment signing uses this saved signature. Previously signed records
        keep the signature used at the time. Other reports can display a
        “Signed” stamp when no image is registered.
      </p>
      {signature.isLoading ? (
        <p className="text-xs">Loading signature…</p>
      ) : signature.isError ? (
        <p role="alert" className="text-xs text-destructive">
          Could not load signature.
        </p>
      ) : signature.data?.image ? (
        <div className="rounded border bg-white p-3">
          <img
            src={signature.data.image}
            alt={`${user.firstName} ${user.lastName} signature`}
            className="max-h-24 max-w-full object-contain"
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          No signature registered. Signing will stamp “Signed”.
        </p>
      )}
      <label className="block text-xs font-medium">
        Upload signature (PNG/JPEG, up to 256 KB)
        <Input
          type="file"
          aria-label={`Upload signature for ${user.firstName} ${user.lastName}`}
          accept="image/png,image/jpeg"
          disabled={busy}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (
              !["image/png", "image/jpeg"].includes(file.type) ||
              file.size > 256 * 1024
            ) {
              setError("Choose a PNG or JPEG image up to 256 KB.");
              return;
            }
            try {
              const data = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = reject;
                reader.readAsDataURL(file);
              });
              await new Promise<void>((resolve, reject) => {
                const image = new Image();
                image.onload = () => resolve();
                image.onerror = () =>
                  reject(new Error("The signature image could not be read."));
                image.src = data;
              });
              await saveImage(data);
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : "Could not read signature.",
              );
            }
          }}
        />
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !signature.data?.image}
        onClick={() => saveImage(null)}
      >
        Remove signature
      </Button>
      <div className="border-t pt-3 space-y-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label="Management approval role"
            checked={management}
            disabled={busy}
            onChange={(event) => setManagement(event.target.checked)}
          />
          Management — can sign Approved by
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label="HR payroll finalisation role"
            checked={hr}
            disabled={busy}
            onChange={(event) => setHr(event.target.checked)}
          />
          HR payroll user — can finalise and send for payment
        </label>
        <p className="text-xs text-muted-foreground">
          These permissions also require edit access to HR Administration. They
          do not grant access to other modules.
        </p>
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await adminSetPayrollSigning(user.id, management, hr);
              await qc.invalidateQueries({ queryKey: ["admin-users"] });
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : "Could not save roles.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          Save payroll roles
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
