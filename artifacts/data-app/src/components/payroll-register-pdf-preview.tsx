import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function PayrollRegisterPdfPreview({
  pdf,
  fileName,
  onClose,
}: {
  pdf: Blob;
  fileName: string;
  onClose: () => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(pdf);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [pdf]);
  const canPreview = navigator.pdfViewerEnabled !== false;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-6xl">
        <DialogHeader className="pr-6">
          <DialogTitle>Independent Contractor Payroll Report</DialogTitle>
          <DialogDescription>
            {canPreview
              ? "Preview the filtered payroll report before downloading."
              : "Download the report to view it in a PDF reader."}
          </DialogDescription>
        </DialogHeader>
        {canPreview && url && (
          <iframe
            src={url}
            title="Independent Contractor Payroll PDF preview"
            className="h-[65vh] w-full rounded-md border bg-muted"
          />
        )}
        <DialogFooter>
          {url && (
            <Button asChild>
              <a href={url} download={fileName}>
                <Download className="mr-1.5 h-4 w-4" />
                Download PDF
              </a>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
