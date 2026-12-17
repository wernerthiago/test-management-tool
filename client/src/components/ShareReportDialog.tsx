import { useState } from "react";
import { format, formatDistanceToNow } from "date-fns";
import {
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  Link2OffIcon,
  RefreshCwIcon,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { copyToClipboard } from "@/lib/clipboard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const EXPIRY_OPTIONS = [
  { value: "never", label: "Never expires" },
  { value: "7", label: "Expires in 7 days" },
  { value: "30", label: "Expires in 30 days" },
  { value: "90", label: "Expires in 90 days" },
];

type PendingConfirm = "replace" | "revoke" | null;

/** Create, copy, replace or disable the public link to a run's HTML report. */
export function ShareReportDialog({
  testRunId,
  open,
  onOpenChange,
}: {
  testRunId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.reportShares.get.useQuery(
    { testRunId },
    { enabled: open }
  );
  const [expiry, setExpiry] = useState("never");
  const [confirm, setConfirm] = useState<PendingConfirm>(null);

  const refresh = () => utils.reportShares.get.invalidate({ testRunId });
  const createLink = trpc.reportShares.create.useMutation({
    onSuccess: () => {
      toast.success(
        confirm === "replace"
          ? "New link created; the previous one no longer works"
          : "Public link created"
      );
      setConfirm(null);
      refresh();
    },
    onError: error => toast.error(error.message),
  });
  const revokeLink = trpc.reportShares.revoke.useMutation({
    onSuccess: () => {
      toast.success("Public link disabled");
      setConfirm(null);
      refresh();
    },
    onError: error => toast.error(error.message),
  });

  const share = data?.share ?? null;
  const enabled = data?.enabled ?? true;
  const url = share ? `${window.location.origin}${share.path}` : "";
  const busy = createLink.isPending || revokeLink.isPending;

  const create = () =>
    createLink.mutate({
      testRunId,
      expiresInDays: expiry === "never" ? null : Number(expiry),
    });

  const handleCopy = async () => {
    try {
      await copyToClipboard(url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy; select the link and copy it manually");
    }
  };

  const expirySelect = (
    <div className="space-y-2">
      <Label htmlFor="share-expiry">Expiry</Label>
      <Select value={expiry} onValueChange={setExpiry}>
        <SelectTrigger
          id="share-expiry"
          className="w-56"
          data-testid="share-expiry"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EXPIRY_OPTIONS.map(option => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next) setConfirm(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-xl" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GlobeIcon className="h-5 w-5" />
            Share report
          </DialogTitle>
          <DialogDescription>
            Anyone with the link can open this run's report without signing in.
            It shows the run's current results, test case titles, error messages
            and comments.
          </DialogDescription>
        </DialogHeader>

        {!enabled && (
          <Alert data-testid="share-disabled-notice">
            <AlertDescription>
              Public report links are turned off on this server. Existing links
              do not open until an administrator turns them back on.
            </AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <p className="text-sm text-muted-foreground py-2">Loading…</p>
        ) : share ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="share-url">Public link</Label>
              <div className="flex gap-2">
                <Input
                  id="share-url"
                  readOnly
                  value={url}
                  className="font-mono text-xs"
                  onFocus={e => e.currentTarget.select()}
                  data-testid="share-url"
                />
                <Button
                  variant="outline"
                  size="icon"
                  title="Copy link"
                  aria-label="Copy link"
                  onClick={handleCopy}
                  data-testid="share-copy"
                >
                  <CopyIcon className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  title="Open report"
                  aria-label="Open report"
                  asChild
                >
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="share-open"
                  >
                    <ExternalLinkIcon className="h-4 w-4" />
                  </a>
                </Button>
              </div>
              <p
                className="text-xs text-muted-foreground"
                data-testid="share-status"
              >
                {share.expired ? (
                  <span className="font-medium text-destructive">
                    Expired{" "}
                    {share.expiresAt
                      ? format(new Date(share.expiresAt), "PP")
                      : ""}
                  </span>
                ) : share.expiresAt ? (
                  <>Expires {format(new Date(share.expiresAt), "PP")}</>
                ) : (
                  <>Never expires</>
                )}
                {" · "}
                Created{" "}
                {share.createdAt
                  ? formatDistanceToNow(new Date(share.createdAt), {
                      addSuffix: true,
                    })
                  : "—"}
                {" · "}
                {share.lastViewedAt
                  ? `Last viewed ${formatDistanceToNow(new Date(share.lastViewedAt), { addSuffix: true })}`
                  : "Not viewed yet"}
              </p>
            </div>

            {confirm ? (
              <Alert
                variant={confirm === "revoke" ? "destructive" : "default"}
                data-testid="share-confirm-panel"
              >
                <AlertDescription className="space-y-3">
                  <p>
                    {confirm === "revoke"
                      ? "Anyone who has the link will no longer be able to open the report."
                      : "The current link stops working right away and a new one is created. Anyone who has the old link loses access."}
                  </p>
                  {confirm === "replace" && expirySelect}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant={confirm === "revoke" ? "destructive" : "default"}
                      disabled={busy}
                      onClick={() =>
                        confirm === "revoke"
                          ? revokeLink.mutate({ testRunId })
                          : create()
                      }
                      data-testid="share-confirm"
                    >
                      {confirm === "revoke"
                        ? "Disable link"
                        : "Create new link"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-foreground"
                      onClick={() => setConfirm(null)}
                      disabled={busy}
                    >
                      Cancel
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirm("replace")}
                  disabled={!enabled}
                  data-testid="share-replace"
                >
                  <RefreshCwIcon className="h-4 w-4 mr-1" />
                  Create new link
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirm("revoke")}
                  data-testid="share-revoke"
                >
                  <Link2OffIcon className="h-4 w-4 mr-1 text-destructive" />
                  Disable link
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <p
              className="text-sm text-muted-foreground"
              data-testid="share-none"
            >
              This run has no public link.
            </p>
            {expirySelect}
          </div>
        )}

        <DialogFooter>
          {!isLoading && !share && (
            <Button
              onClick={create}
              disabled={!enabled || busy}
              data-testid="share-create"
            >
              Create public link
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
