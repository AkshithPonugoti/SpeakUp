import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle } from 'lucide-react';
import { Link } from 'wouter';

export default function NotFound() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen w-full flex items-center justify-center bg-background p-4 focus:outline-none">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <AlertCircle aria-hidden="true" className="h-8 w-8 text-destructive" />
            <h1 className="text-fluid-page-title font-bold text-foreground">
              Page not found
            </h1>
          </div>

          <p className="mt-4 text-sm text-muted-foreground">
            The page may have moved or the address may be incorrect.
          </p>
          <Link href="/" className="mt-6 inline-flex font-semibold text-primary hover:underline">
            Return to SpeakUp
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
