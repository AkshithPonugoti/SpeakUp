import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DataErrorStateProps {
  title: string;
  description: string;
  onRetry: () => void;
  isRetrying?: boolean;
  headingLevel?: "h2" | "h3";
  className?: string;
}

export function DataErrorState({
  title,
  description,
  onRetry,
  isRetrying = false,
  headingLevel: Heading = "h2",
  className,
}: DataErrorStateProps) {
  return (
    <div
      role="alert"
      aria-busy={isRetrying || undefined}
      className={cn(
        "rounded-xl border border-border/60 bg-card/50 p-6 text-center",
        className,
      )}
    >
      <AlertTriangle
        aria-hidden="true"
        className="mx-auto mb-3 h-8 w-8 text-destructive"
      />
      <Heading className="text-lg font-bold">{title}</Heading>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        {description}
      </p>
      <Button
        type="button"
        variant="outline"
        className="mt-4"
        disabled={isRetrying}
        onClick={onRetry}
      >
        {isRetrying ? "Trying again..." : "Try again"}
      </Button>
    </div>
  );
}
