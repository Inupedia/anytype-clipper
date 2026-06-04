(() => {
  const META_NAMES = [
    "citation_title",
    "citation_author",
    "citation_publication_date",
    "citation_journal_title",
    "citation_conference_title",
    "citation_pdf_url",
    "dc.title",
    "dc.creator",
    "dc.date",
    "dc.source",
    "prism.publicationName",
    "article:published_time",
    "author",
    "description"
  ];

  function metaContent(selector) {
    const node = document.querySelector(selector);
    return node?.getAttribute("content")?.trim() || "";
  }

  function allMeta(name) {
    return Array.from(document.querySelectorAll(`meta[name="${CSS.escape(name)}"], meta[property="${CSS.escape(name)}"]`))
      .map((node) => node.getAttribute("content")?.trim())
      .filter(Boolean);
  }

  function collectMetadata() {
    const metadata = {};
    for (const name of META_NAMES) {
      const values = allMeta(name);
      if (values.length === 1) metadata[name] = values[0];
      if (values.length > 1) metadata[name] = values;
    }

    metadata.ogTitle = metaContent('meta[property="og:title"]');
    metadata.ogDescription = metaContent('meta[property="og:description"]');
    metadata.ogSiteName = metaContent('meta[property="og:site_name"]');
    metadata.canonical = document.querySelector('link[rel="canonical"]')?.href || "";
    metadata.documentTitle = document.title || "";
    return metadata;
  }

  function normalizeWhitespace(text) {
    return String(text || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractPage() {
    const metadata = collectMetadata();
    let article = null;

    if (globalThis.Readability) {
      const clone = document.cloneNode(true);
      article = new globalThis.Readability(clone, {
        keepClasses: false,
        charThreshold: 300
      }).parse();
    }

    const title = article?.title || metadata.ogTitle || metadata.documentTitle || location.href;
    const text = normalizeWhitespace(article?.textContent || document.body?.innerText || "");
    const byline = article?.byline || metadata.author || "";
    const siteName = article?.siteName || metadata.ogSiteName || location.hostname;
    const excerpt = article?.excerpt || metadata.ogDescription || metadata.description || "";

    return {
      kind: "webpage",
      title,
      url: location.href,
      byline,
      siteName,
      excerpt,
      text,
      length: text.length,
      metadata
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "EXTRACT_CURRENT_PAGE") return false;

    try {
      sendResponse({ ok: true, source: extractPage() });
    } catch (error) {
      sendResponse({
        ok: false,
        error: error?.message || "Failed to extract this page."
      });
    }
    return true;
  });
})();
