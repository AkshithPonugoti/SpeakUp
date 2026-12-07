import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster as SonnerToaster } from '@/components/ui/sonner';
import { Route, Switch, Router as WouterRouter, Redirect, useLocation } from 'wouter';
import { AuthProvider, storeReturnPath, useAuth } from '@workspace/auth-web';
import { ThemeProvider } from '@/components/ThemeProvider';
import Landing from '@/pages/Landing';
import NotFound from '@/pages/not-found';
import { applyRouteMetadata, getRouteMetadata } from '@/lib/route-metadata';
import { Loader2 } from 'lucide-react';
import { lazy, Suspense, Component, useEffect, type ReactNode } from 'react';

// Pages
const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Practice = lazy(() => import('./pages/Practice'));
const RecordPage = lazy(() => import('./pages/Record'));
const Analysis = lazy(() => import('./pages/Analysis'));
const HistoryPage = lazy(() => import('./pages/History'));
const Achievements = lazy(() => import('./pages/Achievements'));
const Coaching = lazy(() => import('./pages/Coaching'));
const Profile = lazy(() => import('./pages/Profile'));
const Roleplay = lazy(() => import('./pages/Roleplay'));
const RoleplayLive = lazy(() => import('./pages/RoleplayLive'));
const MicroDrill = lazy(() => import('./pages/MicroDrill'));
const Organizations = lazy(() => import('./pages/Organizations'));
const Programs = lazy(() => import('./pages/Programs'));
const PersonalCoach = lazy(() => import('./pages/PersonalCoach'));
const SharedReport = lazy(() => import('./pages/SharedReport'));
const SidebarLayout = lazy(() =>
  import('@/components/layout/SidebarLayout').then((module) => ({
    default: module.SidebarLayout,
  })),
);

function LoadingPage() {
  return <main id="main-content" tabIndex={-1} role="status" aria-live="polite" className="flex min-h-[60dvh] items-center justify-center gap-3 bg-background focus:outline-none"><Loader2 aria-hidden="true" className="h-6 w-6 animate-spin motion-reduce:animate-none text-primary" />Loading your workspace…</main>;
}

function PrivatePageLoading() {
  return <div role="status" aria-live="polite" className="flex min-h-[50dvh] items-center justify-center gap-3"><Loader2 aria-hidden="true" className="h-6 w-6 animate-spin motion-reduce:animate-none text-primary" />Loading page…</div>;
}

function MetadataController() {
  const [location] = useLocation();

  useEffect(() => {
    applyRouteMetadata(getRouteMetadata(location));
  }, [location]);

  return null;
}

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <main id="main-content" tabIndex={-1} role="alert" className="mx-auto max-w-lg space-y-4 p-8"><h1 className="text-xl font-semibold">This page could not be loaded</h1><p className="text-sm text-muted-foreground">Check your connection, then reload to try again.</p><button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => window.location.reload()}>Reload page</button></main> : this.props.children;
  }
}

const queryClient = new QueryClient();

export function AuthUnavailable({ retry, isRetrying }: { retry: () => void; isRetrying: boolean }) {
  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-[60dvh] items-center justify-center bg-background p-6">
      <div role="alert" aria-live="polite" className="w-full max-w-md rounded-2xl border border-border bg-card p-7 text-center shadow-sm">
        <h1 className="text-xl font-semibold">We couldn&apos;t verify your session</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">SpeakUp is temporarily unavailable. Check your connection and try again.</p>
        <button type="button" disabled={isRetrying} onClick={retry} className="mt-5 rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60">
          {isRetrying ? 'Trying again…' : 'Try again'}
        </button>
      </div>
    </main>
  );
}

// Protected Route Wrapper
export function ProtectedRoute({ component: Component, ...rest }: any) {
  const { isAuthenticated, isLoading, isUnauthenticated, isUnavailable, isRefreshing, refresh } = useAuth();

  if (isLoading) {
    return <LoadingPage />;
  }

  if (isUnauthenticated) {
    storeReturnPath(`${window.location.pathname}${window.location.search}`);
    return <Redirect to="/login" />;
  }

  if (isUnavailable || !isAuthenticated) {
    return <AuthUnavailable retry={() => void refresh()} isRetrying={isRefreshing} />;
  }

  return (
    <Suspense fallback={<LoadingPage />}>
      <SidebarLayout>
        <Suspense fallback={<PrivatePageLoading />}>
          <Component {...rest} />
        </Suspense>
      </SidebarLayout>
    </Suspense>
  );
}

function Router() {
  return (
    <Switch>
      {/* Public Routes */}
      <Route path="/" component={Landing} />
      <Route path="/login">
        {() => <Suspense fallback={<LoadingPage />}><Login /></Suspense>}
      </Route>
      <Route path="/share/:shareId">
        {(params) => <Suspense fallback={<LoadingPage />}><SharedReport shareId={params.shareId} /></Suspense>}
      </Route>

      {/* Protected Routes */}
      <Route path="/dashboard">
        {() => <ProtectedRoute component={Dashboard} />}
      </Route>
      <Route path="/practice">
        {() => <ProtectedRoute component={Practice} />}
      </Route>
      <Route path="/record">
        {() => <ProtectedRoute component={RecordPage} />}
      </Route>
      <Route path="/analysis/:id">
        {(params) => <ProtectedRoute component={Analysis} id={params.id} />}
      </Route>
      <Route path="/history">
        {() => <ProtectedRoute component={HistoryPage} />}
      </Route>
      <Route path="/achievements">
        {() => <ProtectedRoute component={Achievements} />}
      </Route>
      <Route path="/coaching">
        {() => <ProtectedRoute component={Coaching} />}
      </Route>
      <Route path="/roleplay">
        {() => <ProtectedRoute component={Roleplay} />}
      </Route>
      <Route path="/roleplay/live">
        {() => <ProtectedRoute component={RoleplayLive} />}
      </Route>
      <Route path="/micro-drills">
        {() => <ProtectedRoute component={MicroDrill} />}
      </Route>
      <Route path="/organizations">
        {() => <ProtectedRoute component={Organizations} />}
      </Route>
      <Route path="/programs">
        {() => <ProtectedRoute component={Programs} />}
      </Route>
      <Route path="/personal-coach">
        {() => <ProtectedRoute component={PersonalCoach} />}
      </Route>
      <Route path="/profile">
        {() => <ProtectedRoute component={Profile} />}
      </Route>

      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ThemeProvider defaultTheme="dark">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <WouterRouter base={import.meta.env.BASE_URL?.replace(/\/$/, '') || ''}>
            <PageBoundary>
              <MetadataController />
              <Router />
            </PageBoundary>
          </WouterRouter>
          <SonnerToaster richColors closeButton position="bottom-right" />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
