"""Crawlable HTML for the public pages.

The app is a client-rendered SPA: ``index.html`` ships an empty ``#root`` and
the browser fills it in. Google can render that, but link unfurlers, Bing and
other crawlers often cannot, and every public URL otherwise returns the same
title and description.

This module is a small server-side pre-renderer. For the known public routes it
returns the built ``index.html`` with:

* a route-specific ``<title>``, description, canonical and Open Graph tags,
* JSON-LD structured data (``SoftwareApplication`` on the landing page),
* a ``<noscript>`` content block with the page's real heading and copy.

The React app still takes over on load, so signed-in behaviour is unchanged.
``/app/*`` stays client-only and is deliberately excluded from the sitemap and
disallowed in ``robots.txt``.
"""

from __future__ import annotations

import html
import json
import os
import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from fastapi import Request

APP_NAME = "Liveit"
LANDING_DESCRIPTION = (
    "Liveit turns your phone and browser activity into a clear picture of your "
    "attention, then helps you protect the hours that matter with private focus "
    "sessions and distraction blocking."
)


@dataclass(frozen=True)
class PublicPage:
    path: str
    title: str
    description: str
    heading: str
    body: tuple[str, ...]
    page_type: str = "WebPage"
    priority: str = "0.6"
    changefreq: str = "monthly"


PUBLIC_PAGES: tuple[PublicPage, ...] = (
    PublicPage(
        path="/",
        title="Liveit — Private screen time, focus and attention tracker",
        description=LANDING_DESCRIPTION,
        heading="Know where your attention goes.",
        body=(
            "A private dashboard for the time you spend on your phone and in "
            "your browser, with a focus timer and distraction blocking that sit "
            "next to the numbers instead of judging them.",
            "Liveit counts screen time, app opens and browser minutes by "
            "hostname, then syncs the daily totals to your own account. It never "
            "reads page content, full URLs, form data or credentials.",
            "Track phone and browser time together, see where the hours went, "
            "and protect deep-work blocks with app and website allow-lists.",
        ),
        page_type="SoftwareApplication",
        priority="1.0",
        changefreq="weekly",
    ),
    PublicPage(
        path="/privacy",
        title="Privacy Policy — Liveit",
        description=(
            "What Liveit records, why it records it, and the control you keep "
            "over your data."
        ),
        heading="Privacy Policy",
        body=(
            "Liveit records hostnames and minutes, not page content, full URLs, "
            "form data or credentials. Your data belongs to your account and can "
            "be exported or deleted at any time.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/terms",
        title="Terms of Service — Liveit",
        description="The rules for using Liveit and its browser extension.",
        heading="Terms of Service",
        body=(
            "These terms describe acceptable use, browser permissions, focus "
            "mode, data ownership and the limits of the service.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/cookies",
        title="Cookie Policy — Liveit",
        description=(
            "The two essential sign-in cookies Liveit uses, the local "
            "preferences it stores, and why there are no tracking cookies."
        ),
        heading="Cookie Policy",
        body=(
            "Liveit uses two essential cookies for sign-in and a few local "
            "preferences for your view. There are no analytics, advertising or "
            "cross-site tracking cookies.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/data-deletion",
        title="Data Deletion — Liveit",
        description="How to export or delete your Liveit account data.",
        heading="Data Deletion",
        body=(
            "You can export your data as JSON from Settings, or request deletion "
            "of your account and its rows by email.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/accessibility",
        title="Accessibility Statement — Liveit",
        description=(
            "Liveit aims to be usable with a keyboard, a screen reader and "
            "reduced-motion settings."
        ),
        heading="Accessibility Statement",
        body=(
            "Liveit targets keyboard operation, screen-reader labelling and "
            "reduced-motion support across the landing page and dashboard.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/contact",
        title="Contact — Liveit",
        description="Who runs this Liveit instance, and how to reach them.",
        heading="Contact",
        body=(
            "Support, privacy, security and complaint contacts for the Liveit "
            "instance.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/complaints",
        title="Complaints — Liveit",
        description="How to raise a complaint about Liveit and what happens next.",
        heading="Complaints",
        body=(
            "How to raise a complaint, what information to include, and the "
            "response timeline.",
        ),
        priority="0.3",
    ),
)

_FALLBACK_INDEX = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Liveit</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
"""

_dist_dir: Path | None = None
_index_cache: tuple[float, str] | None = None


def configure(dist_dir: Path | None) -> None:
    """Tell the renderer where the built ``index.html`` lives."""
    global _dist_dir, _index_cache
    _dist_dir = dist_dir
    _index_cache = None


def _index_html() -> str:
    """Return the built shell, cached until its mtime changes."""
    global _index_cache

    if _dist_dir is None:
        return _FALLBACK_INDEX

    index = _dist_dir / "index.html"
    try:
        mtime = index.stat().st_mtime
    except OSError:
        return _FALLBACK_INDEX

    if _index_cache is not None and _index_cache[0] == mtime:
        return _index_cache[1]

    try:
        content = index.read_text(encoding="utf-8")
    except OSError:
        return _FALLBACK_INDEX

    _index_cache = (mtime, content)
    return content


def base_url(request: Request) -> str:
    """Public origin for canonical URLs.

    Prefer an explicit setting so a spoofed ``Host`` header cannot poison the
    canonical link or sitemap. Fall back to the request origin in local dev.
    """
    configured = (
        os.getenv("PUBLIC_BASE_URL")
        or os.getenv("SITE_URL")
        or os.getenv("FRONTEND_URL")
        or ""
    ).strip().rstrip("/")
    # `FRONTEND_URL` is also used for local OAuth, so ignore loopback values:
    # a localhost canonical would be worse than trusting the request host.
    if configured and "localhost" not in configured and "127.0.0.1" not in configured:
        return configured
    return str(request.base_url).rstrip("/")


def _page_url(page: PublicPage, base: str) -> str:
    return base + ("/" if page.path == "/" else page.path)


def _set(pattern: str, replacement: str, document: str) -> str:
    """Replace the first match, leaving the document alone when it is absent."""
    return re.sub(pattern, replacement, document, count=1, flags=re.S)


def _json_ld(page: PublicPage, url: str) -> dict:
    if page.page_type == "SoftwareApplication":
        return {
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            "name": APP_NAME,
            "url": url,
            "description": page.description,
            "applicationCategory": "ProductivityApplication",
            "operatingSystem": "Android, ChromeOS, Windows, macOS, Linux",
            "browserRequirements": "Chrome, Edge or Firefox with extension support",
            "isAccessibleForFree": True,
            "offers": {
                "@type": "Offer",
                "price": "0",
                "priceCurrency": "USD",
            },
        }
    return {
        "@context": "https://schema.org",
        "@type": page.page_type,
        "name": page.title,
        "headline": page.heading,
        "description": page.description,
        "url": url,
        "isPartOf": {
            "@type": "WebSite",
            "name": APP_NAME,
            "url": base_url_from(url),
        },
    }


def base_url_from(url: str) -> str:
    """Strip a page path from a canonical URL without extra dependencies."""
    marker = "://"
    if marker not in url:
        return url
    scheme, rest = url.split(marker, 1)
    host = rest.split("/", 1)[0]
    return f"{scheme}://{host}"


def _noscript(page: PublicPage, base: str) -> str:
    heading = html.escape(page.heading)
    paragraphs = "".join(
        f"<p>{html.escape(paragraph)}</p>" for paragraph in page.body
    )
    links = "".join(
        f'<li><a href="{html.escape(_page_url(other, base))}">'
        f"{html.escape(other.heading)}</a></li>"
        for other in PUBLIC_PAGES
        if other.path != "/"
    )
    sign_in = (
        f'<p><a href="{html.escape(base)}/app">Open the dashboard</a></p>'
        if page.path == "/"
        else ""
    )
    return (
        '<noscript><main class="seo-fallback">'
        f"<h1>{heading}</h1>{paragraphs}{sign_in}"
        f"<nav aria-label=\"Public pages\"><ul>{links}</ul></nav>"
        "</main></noscript>"
    )


def render(page: PublicPage, request: Request) -> str:
    """Return the built shell with route-specific, crawlable markup."""
    base = base_url(request)
    url = _page_url(page, base)
    title = html.escape(page.title, quote=True)
    description = html.escape(page.description, quote=True)
    document = _index_html()

    document = _set(r"<title>.*?</title>", f"<title>{title}</title>", document)
    document = _set(
        r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
        f'<meta name="description" content="{description}" />',
        document,
    )
    document = _set(
        r'<link\s+rel="canonical"\s+href="[^"]*"\s*/?>',
        f'<link rel="canonical" href="{html.escape(url, quote=True)}" />',
        document,
    )

    def set_content(pattern: str, value: str, document: str) -> str:
        """Swap the content attribute of an existing tag, or add the tag."""
        escaped = html.escape(value, quote=True)
        match = re.search(pattern, document, flags=re.S)
        if match:
            tag = re.sub(
                r'content="[^"]*"', f'content="{escaped}"', match.group(0), count=1
            )
            return document[: match.start()] + tag + document[match.end() :]
        attribute = "property" if "og:" in pattern else "name"
        key = re.search(r'"((?:og|twitter):[a-z]+)"', pattern)
        if key is None:
            return document
        tag = f'<meta {attribute}="{key.group(1)}" content="{escaped}" />'
        return document.replace("</head>", f"{tag}</head>", 1)

    for pattern, value in (
        (r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>', url),
        (r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>', page.title),
        (
            r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>',
            page.description,
        ),
        (r'<meta\s+name="twitter:title"\s+content="[^"]*"\s*/?>', page.title),
        (
            r'<meta\s+name="twitter:description"\s+content="[^"]*"\s*/?>',
            page.description,
        ),
    ):
        document = set_content(pattern, value, document)

    structured = json.dumps(_json_ld(page, url), ensure_ascii=False)
    # A literal </script> inside JSON would close the tag early.
    structured = structured.replace("</", "<\\/")
    document = document.replace(
        "</head>",
        f'<script type="application/ld+json">{structured}</script></head>',
        1,
    )

    if '<div id="root"></div>' in document:
        document = document.replace(
            '<div id="root"></div>',
            f'<div id="root"></div>{_noscript(page, base)}',
            1,
        )
    else:
        document = document.replace(
            "</body>", f"{_noscript(page, base)}</body>", 1
        )

    return document


def robots_txt(request: Request) -> str:
    base = base_url(request)
    return (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /app/\n"
        "Disallow: /api/\n"
        "Disallow: /ready\n"
        "\n"
        f"Sitemap: {base}/sitemap.xml\n"
    )


def sitemap_xml(request: Request) -> str:
    base = base_url(request)
    lastmod = date.today().isoformat()
    entries = "".join(
        "  <url>\n"
        f"    <loc>{html.escape(_page_url(page, base))}</loc>\n"
        f"    <lastmod>{lastmod}</lastmod>\n"
        f"    <changefreq>{page.changefreq}</changefreq>\n"
        f"    <priority>{page.priority}</priority>\n"
        "  </url>\n"
        for page in PUBLIC_PAGES
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}"
        "</urlset>\n"
    )
