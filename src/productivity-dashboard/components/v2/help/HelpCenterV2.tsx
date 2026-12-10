/**
 * HelpCenterV2 — /help and /help/<article>: how to use PlatoVue
 * (owner, 2026-10-11). Search every article in the browser; browse by area;
 * read one article, with a button to the page it describes. Articles are data
 * (help/articles.ts), and the page ones read the same text as the page's own
 * help drawer.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Search, Sparkles } from 'lucide-react';
import { Badge, Button, Input } from '../../common/controls';
import { PageTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { HELP_ARTICLES, helpArticleById } from '../../../help/articles';
import { searchHelp } from '../../../help/search';
import { HELP_AREA_LABEL, type HelpArticle, type HelpLink } from '../../../help/types';
import { helpIndexCards, phoneEyebrows } from './helpIndex';
import { takeHelpQuery } from './helpQueryHandoff';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { runHelpAssistant, type HelpExcerpt } from '../../../services/assistantService';
import type { AssistantAnswer, CitationRef } from '../../../types/assistantTypes';
import { getPathFromTab, type TabType } from '../../../routes/routes';
import { AnswerBlocks, type SourceTarget } from '../assistant/AnswerBlocks';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';

/** An article as the model reads it: summary, then each section's heading, paragraphs and bullets. */
function excerptOf(article: HelpArticle): HelpExcerpt {
  const parts = [article.summary];
  for (const section of article.sections) {
    if (section.heading) parts.push(`${section.heading}:`);
    parts.push(...(section.paragraphs ?? []), ...(section.bullets ?? []).map(b => `- ${b}`));
  }
  return { id: article.id, title: article.title, text: parts.join('\n') };
}

/** A help answer's sources are articles ("help:<id>"); they open in Help. */
const helpSourceTarget = (citation: CitationRef): SourceTarget | null =>
  citation.key_path.startsWith('help:') ? { tab: 'help', params: { article: citation.key_path.slice(5) } } : null;

/** /help/<id> → id; /help → null. */
export function helpArticleIdFromPath(pathname: string): string | null {
  const match = /^\/help\/([^/?#]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

export const helpArticlePath = (id: string) => `/help/${encodeURIComponent(id)}`;

function LinkButton({ link, onGo }: { link: HelpLink; onGo: (path: string) => void }) {
  const path = 'route' in link ? link.route : helpArticlePath(link.article);
  return (
    <button
      type="button"
      onClick={() => onGo(path)}
      className="inline-flex min-h-[44px] items-center gap-1 rounded-sm text-sm font-medium text-primary underline underline-offset-2 hover:text-primary/80 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {link.label}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

function ArticleView({ article, onGo }: { article: HelpArticle; onGo: (path: string) => void }) {
  return (
    <article className="max-w-3xl" data-testid="help-article">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => onGo('/help')} className="-ml-3 text-muted-foreground">
        Help
      </Button>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{HELP_AREA_LABEL[article.area]}</span>
        {article.audience === 'admin' && <Badge tone="neutral">For admins</Badge>}
      </div>
      <PageTitle className="mt-1">{article.title}</PageTitle>
      <p className="mt-2 text-base text-muted-foreground">{article.summary}</p>
      {article.route && (
        <Button variant="primary" className="mt-4 w-full md:w-auto" icon={ArrowRight} onClick={() => onGo(article.route as string)}>
          Open this page
        </Button>
      )}
      <div className="mt-6 flex flex-col gap-6">
        {article.sections.map((section, i) => (
          <section key={i} className="flex flex-col gap-2">
            {section.heading && <h2 className="text-base font-semibold text-foreground tracking-tight">{section.heading}</h2>}
            {section.paragraphs?.map((p, j) => (
              <p key={j} className="text-sm leading-relaxed text-foreground max-w-prose">{p}</p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="list-disc pl-5 flex flex-col gap-1.5 text-sm leading-relaxed text-foreground max-w-prose">
                {section.bullets.map((b, j) => <li key={j}>{b}</li>)}
              </ul>
            )}
            {section.links && section.links.length > 0 && (
              <div className="flex flex-wrap gap-x-4">
                {section.links.map((link, j) => <LinkButton key={j} link={link} onGo={onGo} />)}
              </div>
            )}
          </section>
        ))}
      </div>
    </article>
  );
}

function ArticleRow({ article, snippet, onGo }: { article: HelpArticle; snippet?: string; onGo: (path: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onGo(helpArticlePath(article.id))}
        className="flex w-full min-h-[44px] flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="text-sm font-medium text-foreground">{article.title}</span>
        <span className="text-xs text-muted-foreground line-clamp-2">{snippet ?? article.summary}</span>
      </button>
    </li>
  );
}

export function HelpCenterV2() {
  const location = useLocation();
  const navigate = useNavigate();
  const articleId = helpArticleIdFromPath(location.pathname);
  const article = articleId ? helpArticleById(articleId) : null;
  // /help?q=… opens with the words in the box, and so does the page finder's
  // "Search help for …", which hands its words over in memory (helpQueryHandoff),
  // read once per arrival here, so a typed name never reaches the address.
  const searchParam = new URLSearchParams(location.search).get('q') ?? '';
  const [query, setQuery] = useState(searchParam);
  useEffect(() => { if (searchParam) setQuery(searchParam); }, [searchParam]);
  useEffect(() => {
    const handed = takeHelpQuery();
    if (handed) setQuery(handed);
  }, [location.key]);
  const inputRef = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => searchHelp(HELP_ARTICLES, query), [query]);
  const { aiConfig, isAiEnabled } = useDashboard();
  const canAsk = !!aiConfig?.apiKey && isAiEnabled;
  const [answer, setAnswer] = useState<{ question: string; answer: AssistantAnswer } | null>(null);
  const [asking, setAsking] = useState(false);
  const askRun = useRef(0);

  // The answer belongs to the words it was asked with; new words clear it.
  useEffect(() => { setAnswer(prev => (prev && prev.question !== query.trim() ? null : prev)); }, [query]);

  const ask = async () => {
    const question = query.trim();
    if (!question || asking) return;
    const run = ++askRun.current;
    setAsking(true);
    const result = await runHelpAssistant({
      question,
      excerpts: hits.slice(0, 5).map(h => excerptOf(h.article)),
      aiConfig: aiConfig ? { ...aiConfig, aiEnabled: isAiEnabled } : null,
    });
    if (run !== askRun.current) return;
    setAnswer({ question, answer: result });
    setAsking(false);
  };

  const openTab = (tab: string, params?: Record<string, string>) => {
    if (tab === 'help') { onGo(params?.article ? helpArticlePath(params.article) : '/help'); return; }
    onGo(getPathFromTab(tab as TabType));
  };
  const cards = useMemo(() => helpIndexCards(HELP_ARTICLES), []);
  const cardEyebrowsOnPhone = useMemo(() => phoneEyebrows(cards), [cards]);

  const onGo = (path: string) => {
    navigate(path);
    window.scrollTo?.({ top: 0 });
  };

  // Opening Help puts the cursor in the search box on a desktop.
  const phone = useIsMobile(768);
  useEffect(() => {
    if (!articleId && !phone) inputRef.current?.focus();
  }, [articleId, phone]);

  // The shell's <main> already pads a phone page by 16px; Help adds its own
  // room only from md up, so it starts where every other page does.
  if (articleId) {
    return (
      <div className="md:px-6 md:py-6">
        {article ? <ArticleView article={article} onGo={onGo} /> : (
          <EmptyStateV2
            size="sm"
            title="That help article does not exist"
            description="It may have been renamed. Search Help for what you need."
            actions={<Button variant="secondary" onClick={() => onGo('/help')}>Go to Help</Button>}
          />
        )}
      </div>
    );
  }

  // Without a key: the state and the way to turn AI on, in the same words at
  // every width. A phone says it under the results, not between the search
  // box and them: the results are the answer.
  const noKeyNote = (
    <p className={`${phone ? 'mt-3 max-w-2xl ' : ''}text-xs text-muted-foreground`}>
      AI off ·{' '}
      <button type="button" onClick={() => onGo('/settings/ai')} className="min-h-[44px] md:min-h-0 font-medium text-primary underline underline-offset-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        Add a key
      </button>
      {' '}to ask in your own words
    </p>
  );

  return (
    <div className="md:px-6 md:py-6">
      {/* The title and the search box: Help is its own explanation. On a
          phone the app bar already says Help, so the title is for screen
          readers there and the search box leads, as SubViewHeader does. */}
      <PageTitle className="max-md:sr-only">Help</PageTitle>
      <div className="md:mt-4 max-w-2xl">
        <label htmlFor="help-search" className="sr-only">Search help</label>
        <Input
          ref={inputRef}
          id="help-search"
          type="search"
          leadingIcon={Search}
          placeholder={phone ? 'Search help, e.g. held interview' : 'Search help, for example: held interview, data window, exempt'}
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && canAsk) { e.preventDefault(); void ask(); } }}
          autoComplete="off"
        />
      </div>

      {query.trim() && (canAsk || !phone) && (
        <div className="mt-3 max-w-2xl" data-testid="help-ask">
          {canAsk ? (
            <Button variant="secondary" icon={Sparkles} onClick={() => { void ask(); }} disabled={asking} className="w-full md:w-auto">
              {asking ? 'Reading the help articles…' : 'Ask in your own words'}
            </Button>
          ) : noKeyNote}
          {asking && <div className="mt-3"><ChartSkeletonV2 height={120} bars={0} /></div>}
          {!asking && answer && (
            <div className="mt-3 glass-panel p-4" aria-live="polite">
              <AnswerBlocks answer={answer.answer} onOpenTab={openTab} onAsk={q => setQuery(q)} sourceTarget={helpSourceTarget} compact />
              {/* The answer's scope: the articles, never the person's data. */}
              <p className="mt-2 text-xs text-muted-foreground">Answered from the help articles only, not your data.</p>
            </div>
          )}
        </div>
      )}

      {query.trim() ? (
        <div className="mt-4 max-w-2xl" role="region" aria-live="polite" aria-label="Search results">
          <p className="text-xs text-muted-foreground">{hits.length === 0 ? 'No article matches every word.' : `${hits.length} ${hits.length === 1 ? 'article' : 'articles'}`}</p>
          {hits.length > 0 ? (
            <ul className="mt-2 flex flex-col divide-y divide-border/60">
              {hits.map(hit => <ArticleRow key={hit.article.id} article={hit.article} snippet={hit.snippet} onGo={onGo} />)}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Try fewer words, or another word for the same thing.</p>
          )}
        </div>
      ) : (
        // Columns, not a grid: cards of different lengths balance across the
        // columns. Pages and Settings are split as the sidebar and the Settings
        // rail split them (help/helpIndex.ts).
        <div className="mt-6 columns-1 gap-4 md:columns-2 xl:columns-3">
          {cards.map((card, index) => {
            // On a phone, one column: an area's name shows once, over the
            // first card after a change of area (helpIndex.ts), and a card
            // that holds only the article of its own name is just that row
            // (the heading stays for screen readers).
            const eyebrow = phone ? cardEyebrowsOnPhone[index] : card.eyebrow;
            const rowOnly = phone && card.articles.length === 1 && card.articles[0].title === card.title;
            return (
              <section key={card.key} className="glass-panel p-4 mb-4 break-inside-avoid" aria-labelledby={`help-card-${card.key}`}>
                {eyebrow && <p className="text-micro font-medium uppercase tracking-wider text-muted-foreground">{eyebrow}</p>}
                <h2 className={rowOnly ? 'sr-only' : 'text-base font-semibold text-foreground tracking-tight'} id={`help-card-${card.key}`}>{card.title}</h2>
                <ul className={rowOnly ? 'flex flex-col' : 'mt-2 flex flex-col'}>
                  {card.articles.map(a => <ArticleRow key={a.id} article={a} onGo={onGo} />)}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {phone && !canAsk && query.trim() && noKeyNote}
    </div>
  );
}

export default HelpCenterV2;
