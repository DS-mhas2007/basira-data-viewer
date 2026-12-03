import { GUIDES } from "@/lib/guides";
import { Link, useLocation } from "@tanstack/react-router";
import { getGuideToolLink } from "@/lib/guide-tools";
import { ArrowLeft, UploadCloud, Sparkles } from "@/components/icons";
import { BasiraLogo } from "@/components/BasiraLogo";
import { AuthActions } from "@/components/AuthActions";

export function GuideSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="space-y-4">
      <h2 className="font-display text-xl font-bold leading-snug sm:text-2xl">{title}</h2>
      {children}
    </section>
  );
}

export function GuideLayout({
  eyebrow,
  eyebrowIcon,
  title,
  intro,
  children,
  ctaTitle = "جرّب التحليل الآن — ملفك يبقى عندك",
  ctaText = "ارفع ملف CSV أو XLSX وابدأ التحليل المحلي دون رفع الملف الأصلي. خدمات الذكاء الاصطناعي اختيارية؛ راجع دليل الخصوصية قبل إرسال بيانات حسّاسة.",
  related = [],
}: {
  eyebrow: string;
  eyebrowIcon?: React.ReactNode;
  title: string;
  intro: string;
  children: React.ReactNode;
  ctaTitle?: string;
  ctaText?: string;
  related?: { to: string; label: string }[];
}) {
  const { pathname } = useLocation();
  const toolLink = getGuideToolLink(pathname);
  const relatedLinks = fillRelatedGuides(pathname, related);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-border/50 bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2">
              <BasiraLogo className="size-7" />
              <span className="font-display text-sm font-bold">MIZYAi</span>
            </Link>
            <span className="text-muted-foreground/40">/</span>
            <Link
              to="/guide"
              className="text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline"
            >
              كل الأدلة
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <AuthActions />
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              جرّب الأداة مجاناً
              <ArrowLeft className="size-3.5" strokeWidth={2.25} />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
        <article className="space-y-10">
          <header className="space-y-4">
            <nav aria-label="مسار التنقل" className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <Link to="/" className="hover:text-primary">MIZYAi</Link>
              <span aria-hidden="true">/</span>
              <Link to="/guide" className="hover:text-primary">أدلة MIZYAi</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{title}</span>
            </nav>
            <span className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-surface-1 px-3 py-1 text-[11px] text-muted-foreground">
              {eyebrowIcon}
              {eyebrow}
            </span>
            <h1 className="font-display text-3xl font-bold leading-[1.35] tracking-tight sm:text-4xl">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">{intro}</p>
          </header>

          {children}

          {relatedLinks.length > 0 && (
            <nav className="space-y-2 rounded-2xl border border-border/50 bg-surface-1 p-5">
              <h2 className="font-display text-sm font-bold">أدلة ذات صلة</h2>
              <ul className="space-y-1.5">
                {relatedLinks.map((r) => (
                  <li key={r.to}>
                    <Link
                      to={r.to as never}
                      className="text-xs text-primary underline-offset-4 transition-colors hover:underline"
                    >
                      {r.label} ←
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div className="rounded-2xl border border-primary/25 bg-primary/5 p-6 text-center">
            <Sparkles className="mx-auto size-6 text-primary" strokeWidth={2} />
            <h2 className="mt-3 font-display text-lg font-bold">{toolLink ? "طبّق ما تعلّمته داخل MIZYAi" : ctaTitle}</h2>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
              {toolLink ? "ارفع ملف CSV أو Excel أولاً. بعد قراءته ستفتح لك مساحة العمل المرتبطة بهذا الدليل تلقائياً، لتتابع التطبيق دون البحث عن الأداة." : ctaText}
            </p>
            {toolLink ? (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <a
                  href={toolLink.href}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  <Sparkles className="size-4" strokeWidth={2} />
                  {toolLink.label}
                  <ArrowLeft className="size-3.5" strokeWidth={2.25} />
                </a>
                <Link
                  to="/"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background/60 px-4 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                >
                  <UploadCloud className="size-4" strokeWidth={2} />
                  ابدأ من الصفحة الرئيسية
                </Link>
              </div>
            ) : (
              <Link
                to="/"
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <UploadCloud className="size-4" strokeWidth={2} />
                افتح MIZYAi وارفع ملفك
              </Link>
            )}
          </div>
        </article>
      </main>
    </div>
  );
}

/** Top up hand-picked related links with same-category guides so every guide links to at least 4 others. */
function fillRelatedGuides(pathname: string, related: { to: string; label: string }[]) {
  const current = pathname.replace(/\/$/, "");
  const seen = new Set([current, ...related.map((r) => r.to)]);
  const category = GUIDES.find((g) => g.to === current)?.category;
  const pool = [
    ...GUIDES.filter((g) => g.category === category),
    ...GUIDES.filter((g) => g.category !== category),
  ];
  const out = [...related];
  for (const g of pool) {
    if (out.length >= 4) break;
    if (seen.has(g.to)) continue;
    seen.add(g.to);
    out.push({ to: g.to, label: g.title });
  }
  return out;
}

