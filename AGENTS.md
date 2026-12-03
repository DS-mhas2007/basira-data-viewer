<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep page titles, descriptions, and self-referencing canonicals in leaf route heads; shared root metadata must remain sitewide to prevent conflicting search identities.
- Reuse the browser-safe SEO helper for guide breadcrumbs and derive the guide-directory structured list from the visible guide catalog so navigation and search metadata stay aligned.
- Keep shared site and publisher identities and guide Article schema in the browser-safe SEO helper; preserve specific HowTo schema alongside Article to avoid divergent publisher metadata.
- Keep native brand glyphs in MIZYAiIcon and share navigation ID mapping through MIZYAiNavIcon with original-icon fallback, so desktop and mobile stay aligned without changing navigation contracts.
- Scope signature glass surfaces and their local visual tokens to theme-glass.css and html[data-theme="glass"], so existing theme tokens and chartTheme remain authoritative.
- Keep conversation input interactions in the shared ChatComposer and auto-scroll only while the reader follows the latest messages, so drafting and reading remain uninterrupted.
- Gate cloud AI through the shared existing-session check and metered wrapper; never create anonymous sessions implicitly, so every AI entry point respects supported account authentication without changing historical quotas.
- Guide pages auto-fill "related guides" to at least 4 links from the shared guide catalog (same category first) so every guide has internal links.
