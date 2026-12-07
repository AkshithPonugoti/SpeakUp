import React from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@workspace/auth-web';
import { 
  Sidebar, 
  SidebarContent, 
  SidebarGroup, 
  SidebarGroupContent, 
  SidebarMenu, 
  SidebarMenuItem, 
  SidebarMenuButton,
  SidebarHeader,
  SidebarFooter,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { 
  Mic, 
  LayoutDashboard, 
  History, 
  Trophy, 
  Target,
  MessagesSquare,
  UserCircle,
  LogOut,
  Activity,
  Calendar,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

const navItems = [
  { title: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
  { title: 'Practice', icon: Mic, href: '/practice' },
  { title: 'Roleplay', icon: MessagesSquare, href: '/roleplay' },
  { title: 'Programs', icon: Calendar, href: '/programs' },
  { title: 'History', icon: History, href: '/history' },
  { title: 'Coaching', icon: Target, href: '/coaching' },
  { title: 'Achievements', icon: Trophy, href: '/achievements' },
  { title: 'Profile', icon: UserCircle, href: '/profile' },
];

function SidebarNavigation({ location }: { location: string }) {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <nav aria-label="Primary navigation" className="w-full">
      <SidebarGroup>
        <SidebarGroupContent className="pt-4">
          <SidebarMenu>
            {navItems.map((item) => {
              const isActive = location === item.href || (location.startsWith(item.href) && item.href !== '/dashboard');
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive}
                    tooltip={item.title}
                    className="font-medium"
                  >
                    <Link
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      className="flex items-center gap-3 w-full"
                      onClick={() => {
                        if (isMobile) setOpenMobile(false);
                      }}
                    >
                      <item.icon aria-hidden="true" className="w-5 h-5" />
                      <span>{item.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </nav>
  );
}

export function SidebarLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { logout, user } = useAuth();
  const mainRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      mainRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location]);

  return (
    <SidebarProvider>
      <div className="min-h-[100dvh] flex w-full bg-background selection:bg-primary/30">
        <Sidebar className="border-r border-border/50 bg-card">
          <SidebarHeader className="h-16 flex items-center px-4 border-b border-border/50">
            <Link href="/dashboard" className="flex items-center gap-2 font-bold text-xl tracking-tight text-primary transition-opacity hover:opacity-80">
              <Mic className="w-6 h-6" />
              <span>SpeakUp Coach</span>
            </Link>
          </SidebarHeader>
          <SidebarContent>
            <SidebarNavigation location={location} />
            <div className="mx-4 mt-auto mb-6 border-l-2 border-primary/50 bg-sidebar-accent/35 p-4 space-y-3">
              <div className="flex items-center gap-2 text-primary"><Target className="h-4 w-4" /><span className="text-sm font-semibold">Small steps. Clearer words.</span></div>
              <p className="text-xs leading-relaxed text-muted-foreground">Speak, reflect, and try again. Every session is a chance to grow.</p>
              <Link href="/coaching" className="inline-block text-sm font-semibold text-primary hover:underline">Open coaching plan</Link>
            </div>
          </SidebarContent>
          <SidebarFooter className="border-t border-border/50 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 overflow-hidden">
                <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center text-primary font-bold shrink-0">
                  {user?.firstName?.[0] || user?.email?.[0] || 'U'}
                </div>
                <div className="truncate text-sm font-medium">
                  {user?.firstName || user?.email || 'User'}
                </div>
              </div>
              <Button variant="ghost" size="icon" onClick={() => logout()} title="Log out" aria-label="Log out">
                <LogOut className="w-4 h-4 text-muted-foreground" />
              </Button>
            </div>
          </SidebarFooter>
        </Sidebar>
        
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="flex-1 min-w-0 flex flex-col min-h-[100dvh] relative overflow-hidden focus:outline-none"
        >
          <div className="h-16 border-b border-border/50 flex items-center px-4 md:hidden shrink-0 bg-background/80 backdrop-blur-md sticky top-0 z-10">
            <SidebarTrigger aria-label="Open navigation" title="Open navigation" className="h-9 w-9 border border-border/70" />
            <span className="font-bold text-primary ml-4">SpeakUp Coach</span>
          </div>
          <div className="hidden md:flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border/60 bg-card/65 backdrop-blur-xl px-8">
            <div className="flex items-center gap-3 text-sm">
              <span className="font-semibold text-muted-foreground">Your speaking journey</span>
              <span className="text-border">/</span>
              <span className="font-semibold">{location.startsWith('/analysis') ? 'Speech report' : location === '/record' ? 'Recording studio' : navItems.find(item => location === item.href)?.title || 'SpeakUp Coach'}</span>
            </div>
            <Link href="/practice" className="text-xs font-semibold flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-primary hover:bg-primary/10 transition-colors">
              <Mic className="w-3.5 h-3.5" /> Make a little progress today
            </Link>
          </div>
          <div className="flex-1 overflow-auto">
            {children}
          </div>
        </main>
      </div>
    </SidebarProvider>
  );
}
