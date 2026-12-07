export const SPEAKUP_KEYWORDS =
  'public speaking coach, speech practice, communication skills, AI speech feedback';

export type RouteMetadata = {
  title: string;
  description: string;
  keywords: string;
  robots: 'index, follow' | 'noindex, nofollow';
  referrer: 'strict-origin-when-cross-origin' | 'no-referrer';
};

const pages = {
  landing: {
    title: 'SpeakUp | AI Public Speaking Coach',
    description:
      'Practice public speaking with focused AI feedback that helps you communicate with clarity, structure, and confidence.',
  },
  login: {
    title: 'Sign in | SpeakUp',
    description:
      'Sign in or create a SpeakUp account to continue your private speaking practice.',
  },
  dashboard: {
    title: 'Dashboard | SpeakUp',
    description: 'Review your SpeakUp practice activity, goals, and recent progress.',
  },
  practice: {
    title: 'Practice | SpeakUp',
    description: 'Choose a focused speaking exercise and prepare your next SpeakUp session.',
  },
  record: {
    title: 'Recording Studio | SpeakUp',
    description: 'Record a private speaking session for focused feedback in SpeakUp.',
  },
  analysis: {
    title: 'Speech Report | SpeakUp',
    description: 'Review feedback and evidence from your private SpeakUp practice session.',
  },
  history: {
    title: 'Practice History | SpeakUp',
    description: 'Review your saved SpeakUp sessions and speaking progress over time.',
  },
  achievements: {
    title: 'Achievements | SpeakUp',
    description: 'See milestones earned through consistent speaking practice in SpeakUp.',
  },
  coaching: {
    title: 'Coaching Plan | SpeakUp',
    description: 'Follow focused coaching steps based on your recent SpeakUp practice.',
  },
  roleplay: {
    title: 'Roleplay | SpeakUp',
    description: 'Practice realistic conversations in a private SpeakUp roleplay session.',
  },
  programs: {
    title: 'Guided Programs | SpeakUp',
    description: 'Follow a focused five-day SpeakUp program with clear daily speaking assignments.',
  },
  shared: {
    title: 'Shared Speech Report | SpeakUp',
    description: 'View a read-only SpeakUp speech report shared through an expiring private link.',
  },
  profile: {
    title: 'Profile | SpeakUp',
    description: 'Manage your private SpeakUp profile, preferences, and account controls.',
  },
  notFound: {
    title: 'Page not found | SpeakUp',
    description: 'The requested SpeakUp page could not be found.',
  },
} as const;

const privateRoutes = new Set([
  '/dashboard',
  '/practice',
  '/record',
  '/history',
  '/achievements',
  '/coaching',
  '/roleplay',
  '/programs',
  '/profile',
]);

function normalizePath(location: string) {
  const path = location.split(/[?#]/, 1)[0] || '/';
  if (path === '/') return path;
  return `/${path.replace(/^\/+|\/+$/g, '')}`;
}

export function getRouteMetadata(location: string): RouteMetadata {
  const path = normalizePath(location);
  let page: (typeof pages)[keyof typeof pages] = pages.notFound;

  if (path === '/') page = pages.landing;
  else if (path === '/login') page = pages.login;
  else if (/^\/analysis\/[^/]+$/.test(path)) page = pages.analysis;
  else if (/^\/share\/[^/]+$/.test(path)) page = pages.shared;
  else if (privateRoutes.has(path)) {
    page = pages[path.slice(1) as keyof Omit<typeof pages, 'landing' | 'login' | 'analysis' | 'notFound'>];
  }

  return {
    ...page,
    keywords: SPEAKUP_KEYWORDS,
    robots: path === '/' ? 'index, follow' : 'noindex, nofollow',
    referrer: /^\/share\/[^/]+$/.test(path)
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin',
  };
}

export function getSessionRouteMetadata(topic: string): RouteMetadata {
  const normalizedTopic = topic.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!normalizedTopic) return getRouteMetadata('/analysis/report');
  return {
    title: `${normalizedTopic} | SpeakUp speech report`,
    description: `Review your private SpeakUp feedback for "${normalizedTopic}".`,
    keywords: SPEAKUP_KEYWORDS,
    robots: 'noindex, nofollow',
    referrer: 'strict-origin-when-cross-origin',
  };
}

export function applyRouteMetadata(
  metadata: RouteMetadata,
  target: Document = document,
) {
  target.title = metadata.title;

  const tags = [
    ['name', 'description', metadata.description],
    ['name', 'keywords', metadata.keywords],
    ['name', 'robots', metadata.robots],
    ['name', 'referrer', metadata.referrer],
    ['property', 'og:title', metadata.title],
    ['property', 'og:description', metadata.description],
    ['property', 'og:type', 'website'],
    ['name', 'twitter:card', 'summary'],
    ['name', 'twitter:title', metadata.title],
    ['name', 'twitter:description', metadata.description],
  ] as const;

  for (const [attribute, key, content] of tags) {
    let tag = target.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
    if (!tag) {
      tag = target.createElement('meta');
      tag.setAttribute(attribute, key);
      target.head.append(tag);
    }
    tag.setAttribute('content', content);
  }
}
